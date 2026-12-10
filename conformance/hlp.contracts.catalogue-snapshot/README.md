# Catalogue snapshot vectors

The 1,901 non-RFC number vectors use Node's `JSON.stringify` as their canonical-number oracle. They cover stored binary64 centres originally obtained from Node exponentiation for 10^-324 through 10^308 and their adjacent finite positive bit patterns, plus three boundaries near 2^53. The verifier reads the stored centre bits, since exponentiation can differ between Node builds. Verify their bit patterns, JSON bytes and SHA-256 digests with:

```sh
node conformance/hlp.contracts.catalogue-snapshot/verify-number-vectors.mjs
```

The fixture also contains RFC 8785 Appendix B examples and separate standalone numeric cases. Lone surrogate vectors use JSON escapes: unpaired UTF-16 surrogates have no valid raw UTF-8 encoding.
