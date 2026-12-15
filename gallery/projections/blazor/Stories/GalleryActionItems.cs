namespace Harborline.Gallery.Blazor.Stories;

// BlazingStory's native Actions serializer reflects top-level object properties.
// Keep the original items visible instead of displaying a bare list as {}.
public sealed record GalleryActionItems<T>(IReadOnlyList<T> Values);
