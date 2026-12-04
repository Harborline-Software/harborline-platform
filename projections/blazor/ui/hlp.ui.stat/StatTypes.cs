namespace Harborline.UIAdapters.Blazor.Components.DataDisplay;

/// <summary>A stat's size: Md for a KPI strip, Lg for a card's headline figure.</summary>
public enum StatSize
{
    /// <summary>The default: a 1.625rem value.</summary>
    Md,
    /// <summary>A 2.5rem value.</summary>
    Lg
}

/// <summary>Which way a stat's figure moved. A direction draws a decorative icon; the caption text still states the change.</summary>
public enum StatDirection
{
    /// <summary>No direction and no icon: a plain caption.</summary>
    None,
    /// <summary>The figure went up.</summary>
    Up,
    /// <summary>The figure went down.</summary>
    Down,
    /// <summary>The figure did not change.</summary>
    Flat
}

/// <summary>Whether a caption is good or bad news, independent of its direction (more overdue work is Up and Danger).</summary>
public enum StatTone
{
    /// <summary>Muted text; the default.</summary>
    Neutral,
    /// <summary>Good news.</summary>
    Success,
    /// <summary>Needs attention.</summary>
    Warning,
    /// <summary>Bad news.</summary>
    Danger
}
