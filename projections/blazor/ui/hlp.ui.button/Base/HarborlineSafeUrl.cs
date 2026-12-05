namespace Harborline.UIAdapters.Blazor.Base;

internal static class HarborlineSafeUrl
{
    internal static bool IsAllowed(string? value, bool image = false)
    {
        if (string.IsNullOrEmpty(value) || value.Any(c => char.IsWhiteSpace(c) || char.IsControl(c) || c == '\uFEFF' || c == '\\')) return false;
        for (var i = 0; i < value.Length; i++)
            if (value[i] == '%' && (i + 2 >= value.Length || !Uri.IsHexDigit(value[i + 1]) || !Uri.IsHexDigit(value[i + 2]))) return false;
        var relative = value.StartsWith('/') && !value.StartsWith("//") || value.StartsWith("./") || value.StartsWith("../") || value.StartsWith('?') || value.StartsWith('#');
        var absolute = value.StartsWith("https://", StringComparison.OrdinalIgnoreCase) || !image && value.StartsWith("http://", StringComparison.OrdinalIgnoreCase);
        var data = image && System.Text.RegularExpressions.Regex.IsMatch(value, @"^data:image/(?:png|jpeg|gif|webp|avif)(?:;[^,]*)?,", System.Text.RegularExpressions.RegexOptions.IgnoreCase | System.Text.RegularExpressions.RegexOptions.CultureInvariant);
        if (!relative && !absolute && !data) return false;
        if (data) return Uri.TryCreate(value, UriKind.Absolute, out _);
        if (!Uri.TryCreate(new Uri("https://harborline.invalid/"), value, out var uri)) return false;
        return relative ? uri.Scheme == "https" && uri.Host == "harborline.invalid" : (uri.Scheme == "https" || !image && uri.Scheme == "http") && !string.IsNullOrEmpty(uri.Host);
    }
}
