# T-610 producer pack-entry proof

The focused `pilot-ck-2` fact passed on Linux x64 with SDK 11.0.100 and runtime 11.0.0. It exported one declarative binding twice and checked the reserved kind 20, definition ID, version and full canonical UTF-8 payload on each export. Input and expected bytes are separate written literals in the test.

| Revision | Git object |
| --- | --- |
| Control definition, #1946 | `6710fab280219481d9138fc69acf4222b6d145bf` |
| Platform base | `b6b754d0fbaa81df418c398fdf2738a7ea35313c` |
| Platform test candidate tree, before receipts | `6764e67556d60553003785067390a37826983add` |
| Exporter source blob, before controls and after restoration | `634b85b8dce02c34c70db963e959364458608bc2` |

Each invocation selected only `Harborline.Foundation.Assistance.Tests.AssistanceBindingPackEntryTests.Binding_pack_entry_preserves_identity_and_canonical_bytes_through_reexport`. The two temporary changes were applied individually in the isolated checkout and restored between runs. Each command allowed rebuilding.

| Run | Exit | Outcome |
| --- | ---: | --- |
| [Baseline](baseline.log) | 0 | 1 passed |
| [Entry key](entry-key.log), [temporary change](entry-key.patch) | 1 | 1 failed at the definition-ID assertion, expected `assistance.sample`, actual `2.3.1` |
| [Route bytes](route-bytes.log), [temporary change](route-bytes.patch) | 1 | 1 failed at the payload assertion, first differing byte at offset 612 in the synthetic route |
| [Restored producer](restored.log) | 0 | 1 passed |

The [full native Assistance project](full-project.log) passed all 135 discovered cases with exit code 0, including the exporter fact. The pre-run inventory found 70 fact and theory methods across five classes. The unfiltered run restored and built the project in Release on the restored producer. Evaluated NuGet settings were `NuGetAudit=true` and `NuGetAuditMode=all`. The staged tree before and after execution was `7152721467ad04586dd9e86bcade7f9da950494a`.

```sh
dotnet test projections/dotnet/foundation/hlp.foundation.assistance.tests/Harborline.Foundation.Assistance.Tests.csproj --configuration Release --logger 'console;verbosity=normal' --disable-build-servers
```

## Commands

From the Platform root, with the verified SDK on PATH:

```sh
project=projections/dotnet/foundation/hlp.foundation.assistance.tests/Harborline.Foundation.Assistance.Tests.csproj
test_name=Harborline.Foundation.Assistance.Tests.AssistanceBindingPackEntryTests.Binding_pack_entry_preserves_identity_and_canonical_bytes_through_reexport
dotnet restore "$project" --configfile NuGet.Config
dotnet test "$project" --configuration Release --no-restore --filter "FullyQualifiedName=$test_name" --logger 'console;verbosity=normal' --disable-build-servers
git hash-object projections/dotnet/foundation/hlp.foundation.assistance/AssistanceDefinition.cs
```
