using System.Globalization;

namespace Harborline.UIAdapters.Blazor.Components.DataDisplay;

/// <summary>A record's status tone. A category takes the tone of its first record.</summary>
public enum UnitChartTone
{
    /// <summary>Neutral: a category such as "Not recorded".</summary>
    None,
    /// <summary>Good.</summary>
    Good,
    /// <summary>Fair.</summary>
    Fair,
    /// <summary>Poor.</summary>
    Poor,
    /// <summary>Critical.</summary>
    Critical
}

/// <summary>One record: one cell. Label is what the cell's title and accessible text name.</summary>
/// <param name="Id">Unique among the chart's records.</param>
/// <param name="Label">The record's name, such as "BLR-02 · Boiler 02".</param>
/// <param name="Category">The category the record is counted and coloured under.</param>
/// <param name="Tone">A status tone; null for plain categories.</param>
/// <param name="Openable">False keeps this record's cell a plain mark when the field has an open handler.</param>
public sealed record UnitChartRecord(string Id, string Label, string Category, UnitChartTone? Tone = null, bool Openable = true);

/// <summary>A category as the chart orders and colours it.</summary>
/// <param name="Name">The category name.</param>
/// <param name="Count">How many records it holds.</param>
/// <param name="Slot">The colour slot: a tone, or k0 to k3 for plain categories.</param>
/// <param name="Alternate">A second category on the same tone takes the hatched alternate shade.</param>
public sealed record UnitChartCategory(string Name, int Count, string Slot, bool Alternate);

/// <summary>The ordered, coloured records the parts of a <see cref="HarborlineUnitChart"/> read.</summary>
public sealed class UnitChartModel
{
    private static readonly Dictionary<UnitChartTone, int> Severity = new()
    {
        [UnitChartTone.Critical] = 0, [UnitChartTone.Poor] = 1, [UnitChartTone.Fair] = 2, [UnitChartTone.None] = 3, [UnitChartTone.Good] = 4,
    };

    private UnitChartModel(string mode, string density, IReadOnlyList<UnitChartCategory> categories, IReadOnlyList<UnitChartRecord> records)
    {
        Mode = mode;
        Density = density;
        Categories = categories;
        Records = records;
        ByName = categories.ToDictionary(category => category.Name, StringComparer.Ordinal);
        Index = records.Select((record, position) => (record.Id, position)).ToDictionary(pair => pair.Id, pair => pair.position, StringComparer.Ordinal);
    }

    /// <summary>toned when any category has a status tone, otherwise categorical.</summary>
    public string Mode { get; }
    /// <summary>l, m, s or bar.</summary>
    public string Density { get; }
    /// <summary>Categories in chart order.</summary>
    public IReadOnlyList<UnitChartCategory> Categories { get; }
    /// <summary>Records in chart order.</summary>
    public IReadOnlyList<UnitChartRecord> Records { get; }
    internal IReadOnlyDictionary<string, UnitChartCategory> ByName { get; }
    internal IReadOnlyDictionary<string, int> Index { get; }

    /// <summary>A count in the current culture, as the React host's toLocaleString.</summary>
    public static string Format(int count) => count.ToString("N0", CultureInfo.CurrentCulture);

    /// <summary>The prototype's thresholds (rptUnits): large cells to 40 records, medium to 140, small to 360, a segmented bar above.</summary>
    public static string DensityFor(int count) => count <= 40 ? "l" : count <= 140 ? "m" : count <= 360 ? "s" : "bar";

    /// <summary>Orders categories by severity, then count, then first appearance, and gives each its colour slot.</summary>
    public static UnitChartModel Build(IReadOnlyList<UnitChartRecord> records)
    {
        var ids = new HashSet<string>(StringComparer.Ordinal);
        var groups = new List<(string Name, int Count, UnitChartTone? Tone, int First)>();
        var positions = new Dictionary<string, int>(StringComparer.Ordinal);
        foreach (var record in records)
        {
            if (!ids.Add(record.Id)) throw new InvalidOperationException("unit-chart-duplicate-record");
            if (string.IsNullOrWhiteSpace(record.Category)) throw new InvalidOperationException("unit-chart-category-required");
            if (positions.TryGetValue(record.Category, out var position)) groups[position] = groups[position] with { Count = groups[position].Count + 1 };
            else { positions[record.Category] = groups.Count; groups.Add((record.Category, 1, record.Tone, groups.Count)); }
        }
        // OrderBy is stable, as Array.prototype.sort is in the React host.
        var sorted = groups.OrderBy(group => Severity[group.Tone ?? UnitChartTone.None]).ThenByDescending(group => group.Count).ThenBy(group => group.First).ToList();
        var toned = sorted.Any(group => group.Tone is not null and not UnitChartTone.None);
        var used = new HashSet<string>(StringComparer.Ordinal);
        var plain = 0;
        var categories = sorted.Select(group =>
        {
            if (!toned) return new UnitChartCategory(group.Name, group.Count, group.Tone is null && plain < 4 ? $"k{plain++}" : "none", false);
            var slot = (group.Tone ?? UnitChartTone.None).ToString().ToLowerInvariant();
            return new UnitChartCategory(group.Name, group.Count, slot, !used.Add(slot));
        }).ToList();
        var order = categories.Select((category, position) => (category.Name, position)).ToDictionary(pair => pair.Name, pair => pair.position, StringComparer.Ordinal);
        return new UnitChartModel(toned ? "toned" : "categorical", DensityFor(records.Count), categories, records.OrderBy(record => order[record.Category]).ToList());
    }
}
