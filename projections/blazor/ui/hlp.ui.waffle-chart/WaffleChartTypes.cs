using System.Globalization;
using Harborline.UIAdapters.Blazor.Localization;

namespace Harborline.UIAdapters.Blazor.Components.DataDisplay;

/// <summary>The canonical tone list every report and chart shares; each maps to an existing platform token.</summary>
public enum WaffleTone
{
    /// <summary>--hl-danger.</summary>
    Danger,
    /// <summary>--hl-warning.</summary>
    Warning,
    /// <summary>--hl-muted-foreground, lightened.</summary>
    Neutral,
    /// <summary>--hl-primary.</summary>
    Info,
    /// <summary>--hl-success.</summary>
    Success,
    /// <summary>--hl-chart-accent-3.</summary>
    Accent
}

/// <summary>Non-colour redundancy for status segments.</summary>
public enum WafflePattern
{
    /// <summary>No pattern.</summary>
    Solid,
    /// <summary>Diagonal lines.</summary>
    Hatched,
    /// <summary>Dots.</summary>
    Dotted
}

/// <summary>One category of the waffle: its order is fill order and legend order.</summary>
/// <param name="Key">Stable id, such as "no_work_order".</param>
/// <param name="Label">Legend and table text.</param>
/// <param name="Value">Record count, &gt;= 0.</param>
/// <param name="Tone">One of the canonical tones.</param>
/// <param name="Pattern">Non-colour redundancy; Solid by default.</param>
public sealed record WaffleSegment(string Key, string Label, int Value, WaffleTone Tone, WafflePattern Pattern = WafflePattern.Solid);

/// <summary>The result of <see cref="WaffleChartLayout.ComputeWaffle"/>.</summary>
/// <param name="Unit">Records per cell after scaling.</param>
/// <param name="Columns">Grid columns at the given container width.</param>
/// <param name="TotalCells">How many cells are drawn.</param>
/// <param name="Cells">One segment key per cell, in fill order.</param>
/// <param name="Counts">Cells per segment key.</param>
public sealed record WaffleLayout(long Unit, int Columns, int TotalCells, IReadOnlyList<string> Cells, IReadOnlyDictionary<string, int> Counts);

/// <summary>The waffle's only layout rule, pure and shared with the React host through conformance/hlp.ui.waffle-chart.</summary>
public static class WaffleChartLayout
{
    /// <summary>Lays out the cells: unit scaling to fit maxCells (1, 2, 5, 10, ...), largest-remainder rounding with no non-zero
    /// segment at zero cells, and auto columns (10 at 360px or narrower; 20 above, or 10 when 10 divides the total and 20 does not).</summary>
    /// <param name="segments">The segments in fill order.</param>
    /// <param name="unit">Records per cell, &gt;= 1.</param>
    /// <param name="columns">A fixed column count, or null for auto.</param>
    /// <param name="maxCells">The most cells to draw before the unit rises.</param>
    /// <param name="containerWidth">The chart's inline size; null means wider than 360px.</param>
    public static WaffleLayout ComputeWaffle(IReadOnlyList<WaffleSegment> segments, int unit = 1, int? columns = null, int maxCells = 200, double? containerWidth = null)
    {
        ArgumentNullException.ThrowIfNull(segments);
        if (unit < 1 || maxCells < 1 || columns < 1) throw new InvalidOperationException("waffle-chart-invalid-unit");
        var keys = new HashSet<string>(StringComparer.Ordinal);
        foreach (var segment in segments)
        {
            if (!keys.Add(segment.Key)) throw new InvalidOperationException("waffle-chart-duplicate-segment");
            if (segment.Value < 0) throw new InvalidOperationException("waffle-chart-invalid-value");
        }
        var sum = segments.Sum(segment => (long)segment.Value);
        var scaled = ScaleUnit(sum, unit, maxCells);
        var target = (int)((sum + scaled - 1) / scaled);
        // Largest remainder: floors, then one more cell for the largest remainders, earlier segment first on ties.
        var counts = segments.Select(segment => (int)(segment.Value / scaled)).ToArray();
        var remainders = segments.Select(segment => segment.Value % scaled).ToArray();
        var missing = target - counts.Sum();
        foreach (var index in Enumerable.Range(0, segments.Count).Where(index => remainders[index] > 0).OrderByDescending(index => remainders[index]).ThenBy(index => index))
        {
            if (missing-- <= 0) break;
            counts[index] += 1;
        }
        // Only eligible donors are indexed; priority tracks count, then remainder, then latest index.
        var donors = new PriorityQueue<int, (int Count, long Remainder, int Index)>();
        for (var i = 0; i < counts.Length; i++)
            if (counts[i] >= 2) donors.Enqueue(i, (-counts[i], remainders[i], -i));
        for (var index = 0; index < segments.Count; index++)
        {
            if (segments[index].Value == 0 || counts[index] > 0) continue;
            if (donors.TryDequeue(out var donor, out _) && --counts[donor] >= 2)
                donors.Enqueue(donor, (-counts[donor], remainders[donor], -donor));
            counts[index] = 1;
        }
        var cells = segments.SelectMany((segment, index) => Enumerable.Repeat(segment.Key, counts[index])).ToList();
        return new WaffleLayout(scaled, ChooseColumns(cells.Count, columns, containerWidth), cells.Count, cells,
            segments.Select((segment, index) => (segment.Key, counts[index])).ToDictionary(pair => pair.Key, pair => pair.Item2, StringComparer.Ordinal));
    }

    // Long throughout: a large sum under a small maxCells needs a unit past int.MaxValue, as the React host's numbers allow.
    private static long ScaleUnit(long sum, int unit, int maxCells)
    {
        if ((sum + unit - 1) / unit <= maxCells) return unit;
        for (long decade = 1; ; decade *= 10)
            foreach (var step in new[] { 1, 2, 5 })
            {
                var candidate = step * decade;
                if (candidate >= unit && (sum + candidate - 1) / candidate <= maxCells) return candidate;
            }
    }

    private static int ChooseColumns(int totalCells, int? columns, double? containerWidth)
    {
        if (columns is { } fixedColumns) return fixedColumns;
        if (containerWidth <= 360) return 10;
        return totalCells % 20 != 0 && totalCells % 10 == 0 ? 10 : 20;
    }

    // Every number is formatted for the locale provider's locale (en without one, as React's provider default) with
    // Western digits, which .NET always uses and React requests with numberingSystem latn. .NET pairs Arabic locales'
    // Western digits with the Arabic thousands separator (U+066C) where CLDR's latn symbols use a comma, so it maps.
    internal static string Format(long count, HarborlineLocaleContext? locale)
    {
        var formatted = locale is null ? count.ToString("N0", CultureInfo.GetCultureInfo("en")) : locale.FormatNumber(count, 0, 0);
        // Intl's Spanish (Spain and neutral Spanish) groups only from five digits. Normalize the
        // .NET fallback spelling of four-digit counts, leaving other host formatter output intact.
        var tag = locale?.Locale.Split('-') ?? [];
        var extension = tag.Length > 1 ? Array.FindIndex(tag, 1, part => part.Length == 1) : -1;
        var baseLocale = extension < 0 ? locale?.Locale : string.Join('-', tag[..extension]);
        // The locale API supplies no formatter identity. An override deliberately returning the
        // exact grouped default is indistinguishable; distinct custom results remain unchanged.
        if (count is >= 1_000 and < 10_000
            && (string.Equals(baseLocale, "es-ES", StringComparison.OrdinalIgnoreCase)
                || string.Equals(baseLocale, "es", StringComparison.OrdinalIgnoreCase))
            && formatted == count.ToString("N0", CultureInfo.GetCultureInfo("es-ES")))
            return count.ToString(CultureInfo.InvariantCulture);
        return formatted.Replace('٬', ',');
    }

    internal static string Share(int value, long sum, HarborlineLocaleContext? locale) => $"{Format(value, locale)} ({Format((200L * value + sum) / (2 * sum), locale)}%)";
}
