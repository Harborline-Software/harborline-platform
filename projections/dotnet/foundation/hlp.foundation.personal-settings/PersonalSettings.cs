using System.Text;
using System.Text.Json;

namespace Harborline.Foundation.PersonalSettings;

/// <summary>The host-verified tenant and person; a device is never part of a setting key.</summary>
public readonly record struct SettingsSubject(string TenantId, string PersonId);

/// <summary>A declaration belongs to one package, with the default it supplies when disabled.</summary>
public sealed record SettingDeclaration(string PackageKey, string SettingKey, JsonElement PolicyDefault);

/// <summary>Current user value only. No effective time, device key, or revision history.</summary>
public sealed record PersonalSettingRow(string PackageKey, string SettingKey, JsonElement Value);

/// <summary>A value from storage or policy, or a named reason why none was returned.</summary>
public sealed record PersonalSettingRead(JsonElement? Value, string? Reason);

/// <summary>A mutation outcome, deliberately without any person's value.</summary>
public readonly record struct PersonalSettingResult(string? Refusal);

/// <summary>Stable reasons returned by the store.</summary>
public static class PersonalSettingReasons
{
    /// <summary>The package has not declared the key.</summary>
    public const string Undeclared = "personal_settings.not_declared";
    /// <summary>There is no stored row.</summary>
    public const string NotSaved = "personal_settings.not_saved";
    /// <summary>The tenant has disabled the setting.</summary>
    public const string Disabled = "personal_settings.disabled_by_policy";
    /// <summary>The package row count for this subject would exceed its limit.</summary>
    public const string RowLimit = "personal_settings.row_limit";
    /// <summary>The serialized value exceeds its byte limit.</summary>
    public const string ValueLimit = "personal_settings.value_limit";
    /// <summary>No JSON value was supplied.</summary>
    public const string InvalidValue = "personal_settings.invalid_value";
}

/// <summary>Trusted host port. Authenticated owner, admin and subject-rights checks belong at its boundary.</summary>
public interface IPersonalSettingsStore
{
    /// <summary>Reads only the addressed setting; policy defaults take precedence while disabled.</summary>
    PersonalSettingRead Read(SettingsSubject subject, string packageKey, string settingKey);
    /// <summary>Writes one declared setting within its package bounds.</summary>
    PersonalSettingResult Write(SettingsSubject subject, string packageKey, string settingKey, JsonElement value);
    /// <summary>Deletes one declared setting without revealing its existence.</summary>
    PersonalSettingResult Delete(SettingsSubject subject, string packageKey, string settingKey);
    /// <summary>Sets policy for the tenant without reading any person's value.</summary>
    PersonalSettingResult SetDisabled(string tenantId, string packageKey, string settingKey, bool isDisabled);
    /// <summary>Lists stored rows for an authorized subject-access operation.</summary>
    IReadOnlyList<PersonalSettingRow> ListSubject(SettingsSubject subject);
    /// <summary>Erases only the supplied subject's rows as one operation.</summary>
    void EraseSubject(SettingsSubject subject);
}

/// <summary>Thread-safe, in-memory reference implementation; no relationship to package exports or history.</summary>
public sealed class InMemoryPersonalSettingsStore : IPersonalSettingsStore
{
    /// <summary>Maximum stored keys in one subject's package.</summary>
    public const int MaximumRowsPerPackage = 128;
    /// <summary>Maximum UTF-8 byte count of one stored JSON value.</summary>
    public const int MaximumValueBytes = 16 * 1024;

    private readonly object gate = new();
    private readonly Dictionary<(string Package, string Key), JsonElement> defaults = new();
    private readonly Dictionary<SettingsSubject, Dictionary<(string Package, string Key), JsonElement>> rows = new();
    private readonly HashSet<(string Tenant, string Package, string Key)> disabled = new();

    /// <summary>Copies declarations at the trusted host boundary; duplicate declarations are configuration errors.</summary>
    public InMemoryPersonalSettingsStore(IEnumerable<SettingDeclaration> declarations)
    {
        ArgumentNullException.ThrowIfNull(declarations);
        foreach (var declaration in declarations)
        {
            ArgumentException.ThrowIfNullOrWhiteSpace(declaration.PackageKey);
            ArgumentException.ThrowIfNullOrWhiteSpace(declaration.SettingKey);
            if (CheckValue(declaration.PolicyDefault) is not null)
                throw new ArgumentException("A setting default must be a bounded JSON value.", nameof(declarations));
            defaults.Add((declaration.PackageKey, declaration.SettingKey), declaration.PolicyDefault.Clone());
        }
    }

    /// <inheritdoc />
    public PersonalSettingRead Read(SettingsSubject subject, string packageKey, string settingKey)
    {
        CheckSubject(subject);
        var key = (packageKey, settingKey);
        if (!defaults.TryGetValue(key, out var policyDefault))
            return new(null, PersonalSettingReasons.Undeclared);
        lock (gate)
        {
            if (disabled.Contains((subject.TenantId, packageKey, settingKey)))
                return new(policyDefault, PersonalSettingReasons.Disabled);
            return rows.TryGetValue(subject, out var person) && person.TryGetValue(key, out var value)
                ? new(value, null)
                : new(null, PersonalSettingReasons.NotSaved);
        }
    }

    /// <inheritdoc />
    public PersonalSettingResult Write(SettingsSubject subject, string packageKey, string settingKey, JsonElement value)
    {
        CheckSubject(subject);
        var key = (packageKey, settingKey);
        if (!defaults.ContainsKey(key)) return new(PersonalSettingReasons.Undeclared);
        if (CheckValue(value) is { } fault) return new(fault);
        lock (gate)
        {
            if (disabled.Contains((subject.TenantId, packageKey, settingKey)))
                return new(PersonalSettingReasons.Disabled);
            if (!rows.TryGetValue(subject, out var person))
            {
                person = new();
                rows.Add(subject, person);
            }
            if (!person.ContainsKey(key) && person.Keys.Count(k => k.Package == packageKey) >= MaximumRowsPerPackage)
                return new(PersonalSettingReasons.RowLimit);
            person[key] = value.Clone();
            return new(null);
        }
    }

    /// <inheritdoc />
    public PersonalSettingResult Delete(SettingsSubject subject, string packageKey, string settingKey)
    {
        CheckSubject(subject);
        var key = (packageKey, settingKey);
        if (!defaults.ContainsKey(key)) return new(PersonalSettingReasons.Undeclared);
        lock (gate)
        {
            if (rows.TryGetValue(subject, out var person))
            {
                person.Remove(key);
                if (person.Count == 0) rows.Remove(subject);
            }
            return new(null);
        }
    }

    /// <inheritdoc />
    public PersonalSettingResult SetDisabled(string tenantId, string packageKey, string settingKey, bool isDisabled)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(tenantId);
        if (!defaults.ContainsKey((packageKey, settingKey))) return new(PersonalSettingReasons.Undeclared);
        lock (gate)
        {
            var key = (tenantId, packageKey, settingKey);
            if (isDisabled) disabled.Add(key);
            else disabled.Remove(key);
        }
        return new(null);
    }

    /// <inheritdoc />
    public IReadOnlyList<PersonalSettingRow> ListSubject(SettingsSubject subject)
    {
        CheckSubject(subject);
        lock (gate)
        {
            if (!rows.TryGetValue(subject, out var person)) return [];
            return person.OrderBy(row => row.Key.Package, StringComparer.Ordinal)
                .ThenBy(row => row.Key.Key, StringComparer.Ordinal)
                .Select(row => new PersonalSettingRow(row.Key.Package, row.Key.Key, row.Value)).ToArray();
        }
    }

    /// <inheritdoc />
    public void EraseSubject(SettingsSubject subject)
    {
        CheckSubject(subject);
        lock (gate) rows.Remove(subject);
    }

    private static void CheckSubject(SettingsSubject subject)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(subject.TenantId);
        ArgumentException.ThrowIfNullOrWhiteSpace(subject.PersonId);
    }

    private static string? CheckValue(JsonElement value) => value.ValueKind == JsonValueKind.Undefined
        ? PersonalSettingReasons.InvalidValue
        : Encoding.UTF8.GetByteCount(value.GetRawText()) > MaximumValueBytes ? PersonalSettingReasons.ValueLimit : null;
}
