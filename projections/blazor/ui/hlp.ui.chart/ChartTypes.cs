namespace Harborline.UIAdapters.Blazor.Components.DataDisplay;

/// <summary>Base type for the data a chart draws.</summary>
public abstract record ChartDefinition;

/// <summary>One line of a line chart: its name and a value per category, with gaps for missing values.</summary>
public sealed record LineChartSeries(string Name, IReadOnlyList<double?> Values);

/// <summary>Data for a line chart: the category labels along the axis and the series to plot.</summary>
public sealed record LineChartDefinition(
    IReadOnlyList<string> Categories,
    IReadOnlyList<LineChartSeries> Series) : ChartDefinition;

/// <summary>One slice of a donut chart: its label and value, empty when there is no value.</summary>
public sealed record DonutChartSlice(string Label, double? Value);

/// <summary>Data for a donut chart: the slices to draw.</summary>
public sealed record DonutChartDefinition(
    IReadOnlyList<DonutChartSlice> Slices) : ChartDefinition;

/// <summary>Whether chart animation follows the host or is turned off.</summary>
public enum ChartMotion
{
    /// <summary>Defers to the host motion preference for chart animation.</summary>
    Host,
    /// <summary>Turns off chart animation.</summary>
    Disabled
}

/// <summary>Data for a bar chart: the line contract with non-negative values on a zero-based scale.</summary>
public sealed record BarChartDefinition(
    IReadOnlyList<string> Categories,
    IReadOnlyList<LineChartSeries> Series) : ChartDefinition
{
    /// <summary>Whether the bars rise from the category axis or run along it.</summary>
    public ChartBarOrientation Orientation { get; init; } = ChartBarOrientation.Vertical;

    /// <summary>A named value drawn across the bars, such as an annual budget.</summary>
    public ChartReference? Reference { get; init; }

    /// <summary>The top of the value scale; give separate charts the same maximum to compare them on one scale.</summary>
    public double? Maximum { get; init; }
}

/// <summary>A named value drawn across the bars of a bar chart.</summary>
public sealed record ChartReference(string Label, double Value);

/// <summary>Whether bars rise vertically from the category axis or run horizontally along it.</summary>
public enum ChartBarOrientation
{
    /// <summary>Columns rising from a category axis along the bottom.</summary>
    Vertical,
    /// <summary>Bars running from a category axis along the start edge.</summary>
    Horizontal
}

/// <summary>Data for one whole split into parts, in slice order; shares the donut slice contract.</summary>
public sealed record SegmentedChartDefinition(
    IReadOnlyList<DonutChartSlice> Slices) : ChartDefinition;

/// <summary>How much room the chart takes.</summary>
public enum ChartSize
{
    /// <summary>The bordered chart with its data disclosure.</summary>
    Regular,
    /// <summary>Fits its container with no visible disclosure, for sparklines and card figures; the data stays available to assistive technology.</summary>
    Compact
}

/// <summary>Data for a waffle: a 10 by 10 grid of equal cells, each one percent of the total, filled by slice in order; shares the donut slice contract.</summary>
public sealed record WaffleChartDefinition(
    IReadOnlyList<DonutChartSlice> Slices) : ChartDefinition;
