# Catalogue snapshot vectors

The 1,901 non-RFC number vectors use Node's `JSON.stringify` as their canonical-number oracle. They cover each binary64 power of ten from 10^-324 through 10^308 and its adjacent finite positive bit patterns, plus three boundaries near 2^53. Verify their bit patterns, JSON bytes and SHA-256 digests with:

```sh
node conformance/hlp.contracts.catalogue-snapshot/verify-number-vectors.mjs
```

The remaining binary64 vectors are RFC 8785 Appendix B examples. Lone surrogate vectors use JSON escapes: unpaired UTF-16 surrogates have no valid raw UTF-8 encoding.
