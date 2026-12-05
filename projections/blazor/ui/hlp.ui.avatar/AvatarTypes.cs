namespace Harborline.UIAdapters.Blazor.Components.DataDisplay;

/// <summary>A person's presence, drawn as a dot at the avatar's lower inline-end corner.</summary>
public enum AvatarPresence
{
    /// <summary>No presence dot.</summary>
    None,
    /// <summary>Available.</summary>
    Online,
    /// <summary>Away from the device.</summary>
    Away,
    /// <summary>Busy; do not disturb.</summary>
    Busy,
    /// <summary>Not signed in.</summary>
    Offline
}

/// <summary>An avatar size: Sm 24px, Md 32px, Lg 40px, Xl 120px (Xl adds the coloured presence ring).</summary>
public enum AvatarSize
{
    /// <summary>24px.</summary>
    Sm,
    /// <summary>32px, the default.</summary>
    Md,
    /// <summary>40px.</summary>
    Lg,
    /// <summary>120px with the coloured presence ring.</summary>
    Xl
}
