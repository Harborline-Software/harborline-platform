using System.Text.Json;
using Xunit;

namespace Harborline.Foundation.PersonalSettings.Tests;

public sealed class PersonalSettingsStoreTests
{
    private static readonly string[] RowFields = ["PackageKey", "SettingKey", "Value"];
    private static readonly SettingsSubject Sam = new("tenant-a", "sam");
    private static readonly SettingsSubject Alex = new("tenant-a", "alex");
    private static readonly SettingsSubject OtherSam = new("tenant-b", "sam");

    private static JsonElement Value(string text) => JsonSerializer.SerializeToElement(text);
    private static InMemoryPersonalSettingsStore Store() => new([
        new("harness", "theme", Value("auto")),
        new("assistance", "mode", Value("off")),
    ]);

    [Fact]
    public void Rows_are_keyed_by_tenant_person_package_and_key()
    {
        var store = Store();
        Assert.Null(store.Write(Sam, "harness", "theme", Value("dark")).Refusal);
        Assert.Null(store.Write(Alex, "harness", "theme", Value("light")).Refusal);
        Assert.Null(store.Write(OtherSam, "harness", "theme", Value("contrast")).Refusal);
        Assert.Null(store.Write(Sam, "harness", "theme", Value("blue")).Refusal);
        Assert.Equal("blue", store.Read(Sam, "harness", "theme").Value?.GetString());
        Assert.Equal("light", store.Read(Alex, "harness", "theme").Value?.GetString());
        Assert.Equal("contrast", store.Read(OtherSam, "harness", "theme").Value?.GetString());
    }

    [Fact]
    public void Only_declared_settings_are_stored()
    {
        var store = Store();
        using (var ownedByCaller = JsonDocument.Parse("\"dark\""))
            Assert.Null(store.Write(Sam, "harness", "theme", ownedByCaller.RootElement).Refusal);
        Assert.Equal("dark", store.Read(Sam, "harness", "theme").Value?.GetString());
        Assert.Equal("personal_settings.not_declared", store.Write(Sam, "harness", "not-declared", Value("x")).Refusal);
        Assert.Equal("personal_settings.not_declared", store.Write(Sam, "harness", "mode", Value("x")).Refusal);
        Assert.Equal("personal_settings.not_declared", store.Read(Sam, "harness", "mode").Reason);
        Assert.Single(store.ListSubject(Sam));
    }

    [Fact]
    public void Bounds_refuse_by_name()
    {
        const int rowLimit = 128; // Published interface and README.
        const int maxBytes = 16 * 1024; // Published interface and README.
        var store = new InMemoryPersonalSettingsStore(Enumerable.Range(0, rowLimit + 1)
            .Select(i => new SettingDeclaration("harness", $"key-{i}", Value("default"))));
        for (var index = 0; index < rowLimit; index++)
            Assert.Null(store.Write(Sam, "harness", $"key-{index}", Value("original")).Refusal);
        Assert.Equal("personal_settings.row_limit", store.Write(Sam, "harness", $"key-{rowLimit}", Value("extra")).Refusal);
        Assert.Equal(rowLimit, store.ListSubject(Sam).Count);
        Assert.All(store.ListSubject(Sam), row => Assert.Equal("original", row.Value.GetString()));
        var atLimit = new string('a', maxBytes - 2); // JSON string quotes contribute two UTF-8 bytes.
        Assert.Null(store.Write(Sam, "harness", "key-0", Value(atLimit)).Refusal);
        Assert.Equal("personal_settings.value_limit", store.Write(Sam, "harness", "key-0", Value(atLimit + "a")).Refusal);
        Assert.Equal(atLimit, store.Read(Sam, "harness", "key-0").Value?.GetString());
        Assert.Null(store.Write(Alex, "harness", "key-0", Value("separate quota")).Refusal);
    }

    [Fact]
    public void Admin_policy_switches_a_setting_off_without_reading_it()
    {
        var store = Store();
        Assert.Null(store.Write(Sam, "harness", "theme", Value("dark")).Refusal);
        Assert.Null(store.Write(OtherSam, "harness", "theme", Value("contrast")).Refusal);
        var result = store.SetDisabled(Sam.TenantId, "harness", "theme", true);
        Assert.Null(result.Refusal);
        Assert.Equal(new[] { nameof(PersonalSettingResult.Refusal) }, typeof(PersonalSettingResult).GetProperties().Select(p => p.Name));
        var disabled = store.Read(Sam, "harness", "theme");
        Assert.Equal("auto", disabled.Value?.GetString());
        Assert.Equal("personal_settings.disabled_by_policy", disabled.Reason);
        Assert.Equal("contrast", store.Read(OtherSam, "harness", "theme").Value?.GetString());
        Assert.Equal("personal_settings.disabled_by_policy", store.Write(Sam, "harness", "theme", Value("new")).Refusal);
        Assert.Null(store.SetDisabled(Sam.TenantId, "harness", "theme", false).Refusal);
        Assert.Equal("dark", store.Read(Sam, "harness", "theme").Value?.GetString());
    }

    [Fact]
    public void Lists_and_erases_one_person()
    {
        var store = Store();
        Assert.Null(store.Write(Sam, "harness", "theme", Value("dark")).Refusal);
        Assert.Null(store.Write(Sam, "assistance", "mode", Value("enabled")).Refusal);
        Assert.Null(store.Write(Alex, "harness", "theme", Value("light")).Refusal);
        Assert.Null(store.Write(OtherSam, "harness", "theme", Value("contrast")).Refusal);
        Assert.Equal(new (string, string, string?)[] { ("assistance", "mode", "enabled"), ("harness", "theme", "dark") },
            store.ListSubject(Sam).Select(x => (x.PackageKey, x.SettingKey, x.Value.GetString())));
        store.EraseSubject(Sam);
        Assert.Empty(store.ListSubject(Sam));
        Assert.Equal("light", Assert.Single(store.ListSubject(Alex)).Value.GetString());
        Assert.Equal("contrast", Assert.Single(store.ListSubject(OtherSam)).Value.GetString());
    }

    [Fact]
    public void Utf8_limit_counts_bytes_not_characters()
    {
        var store = Store();
        var exact = "\"" + new string('\u00e9', 8191) + "\"";
        using var fits = JsonDocument.Parse(exact);
        using var exceeds = JsonDocument.Parse(exact.Insert(1, "a"));
        Assert.Null(store.Write(Sam, "harness", "theme", fits.RootElement).Refusal);
        Assert.Equal("personal_settings.value_limit", store.Write(Sam, "harness", "theme", exceeds.RootElement).Refusal);
        Assert.Equal(exact, store.Read(Sam, "harness", "theme").Value?.GetRawText());
    }

    [Fact]
    public async Task Two_parallel_writes_cannot_exceed_one_remaining_slot()
    {
        var store = new InMemoryPersonalSettingsStore(Enumerable.Range(0, 129)
            .Select(i => new SettingDeclaration("harness", $"key-{i}", Value("default"))));
        for (var index = 0; index < 127; index++)
            Assert.Null(store.Write(Sam, "harness", $"key-{index}", Value("original")).Refusal);
        var writes = await Task.WhenAll(
            Task.Run(() => store.Write(Sam, "harness", "key-127", Value("first")).Refusal),
            Task.Run(() => store.Write(Sam, "harness", "key-128", Value("second")).Refusal));
        Assert.Single(writes, code => code is null);
        Assert.Single(writes, code => code == "personal_settings.row_limit");
        Assert.Equal(128, store.ListSubject(Sam).Count);
    }

    [Fact]
    public void Delete_only_removes_the_addressed_row_and_does_not_disclose_existence()
    {
        var store = Store();
        Assert.Null(store.Write(Sam, "harness", "theme", Value("dark")).Refusal);
        Assert.Null(store.Write(Alex, "harness", "theme", Value("light")).Refusal);
        Assert.Null(store.Write(Sam, "assistance", "mode", Value("on")).Refusal);
        Assert.Equal("personal_settings.not_declared", store.Delete(Sam, "harness", "mode").Refusal);
        Assert.Equal(store.Delete(Sam, "harness", "theme"), store.Delete(Sam, "harness", "theme"));
        Assert.Equal("personal_settings.not_saved", store.Read(Sam, "harness", "theme").Reason);
        Assert.Equal("on", store.Read(Sam, "assistance", "mode").Value?.GetString());
        Assert.Equal("light", store.Read(Alex, "harness", "theme").Value?.GetString());
    }

    [Fact]
    public void Invalid_declaration_is_rejected_before_the_store_exists()
    {
        Assert.Throws<ArgumentNullException>(() => new InMemoryPersonalSettingsStore(null!));
        Assert.Throws<ArgumentException>(() => new InMemoryPersonalSettingsStore([new(" ", "theme", Value("auto"))]));
        Assert.Throws<ArgumentException>(() => new InMemoryPersonalSettingsStore([new("harness", " ", Value("auto"))]));
        var missingDefault = Assert.Throws<ArgumentException>(() =>
            new InMemoryPersonalSettingsStore([new("harness", "theme", default)]));
        Assert.Contains("bounded JSON value", missingDefault.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void Tenant_and_person_are_required_for_all_subject_operations()
    {
        var store = Store();
        var missingTenant = new SettingsSubject("", "sam");
        var missingPerson = new SettingsSubject("tenant-a", " ");
        Assert.Throws<ArgumentException>(() => store.Read(missingTenant, "harness", "theme"));
        Assert.Throws<ArgumentException>(() => store.Write(missingPerson, "harness", "theme", Value("dark")));
        Assert.Throws<ArgumentException>(() => store.Delete(missingTenant, "harness", "theme"));
        Assert.Throws<ArgumentException>(() => store.ListSubject(missingPerson));
        Assert.Throws<ArgumentException>(() => store.EraseSubject(missingTenant));
        Assert.Throws<ArgumentException>(() => store.SetDisabled("", "harness", "theme", true));
        Assert.Empty(store.ListSubject(Sam));
    }

    [Fact]
    public void Undefined_value_does_not_replace_a_row()
    {
        var store = Store();
        Assert.Null(store.Write(Sam, "harness", "theme", Value("dark")).Refusal);
        Assert.Equal("personal_settings.invalid_value", store.Write(Sam, "harness", "theme", default).Refusal);
        Assert.Equal("dark", store.Read(Sam, "harness", "theme").Value?.GetString());
    }

    [Fact]
    public void Subject_listing_is_stably_sorted_within_each_package()
    {
        var store = new InMemoryPersonalSettingsStore([
            new("harness", "theme", Value("default")), new("harness", "density", Value("default")),
        ]);
        Assert.Null(store.Write(Sam, "harness", "theme", Value("dark")).Refusal);
        Assert.Null(store.Write(Sam, "harness", "density", Value("cozy")).Refusal);
        Assert.Collection(store.ListSubject(Sam),
            x => Assert.Equal("density", x.SettingKey), x => Assert.Equal("theme", x.SettingKey));
    }

    [Fact]
    public void Rows_are_undated()
    {
        var store = Store();
        Assert.Null(store.Write(Sam, "harness", "theme", Value("old")).Refusal);
        Assert.Null(store.Write(Sam, "harness", "theme", Value("current")).Refusal);
        var only = Assert.Single(store.ListSubject(Sam));
        Assert.Equal("current", only.Value.GetString());
        Assert.Equal(RowFields,
            typeof(PersonalSettingRow).GetProperties().Select(x => x.Name).Order(StringComparer.Ordinal));
    }
}
