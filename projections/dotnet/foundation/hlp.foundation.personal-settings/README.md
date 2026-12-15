# Harborline.Foundation.PersonalSettings

Internal-only Platform contract and reference implementation. One undated value per tenant, person, package and declared key.
The host supplies already verified identity and authorizes owner, policy, and subject-rights operations separately. This module
does not expose routes or implement the API database, pack export, or history.

The reference store retains at most 128 distinct rows per person per package, enough for many independent preferences without
unbounded growth within a package. It accepts at most 16 KiB of UTF-8 JSON per value so settings do not become content storage.
A replacement does not consume a new row. Hitting a bound returns a named refusal with no eviction or truncation.
