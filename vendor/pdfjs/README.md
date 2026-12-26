# PDF.js 6.5.438

The files `pdf.min.mjs`, `pdf.worker.min.mjs` (both from `build/`) and `LICENSE` are unmodified copies from [Mozilla's pdfjs-dist package](https://registry.npmjs.org/pdfjs-dist/-/pdfjs-dist-6.5.438.tgz). Copyright Mozilla Foundation, licensed under [Apache 2.0](LICENSE). See [the upstream release](https://github.com/mozilla/pdf.js/releases/tag/v6.5.438) and [PDF.js documentation](https://mozilla.github.io/pdf.js/getting_started/).

The npm archive's SHA-512 integrity value is `sha512-vg8Pw1x+AFKy4AMDvhuWl5cOYV8d698UoEANoFFhc79hqXDnZQqnOXoxw3HG907WHOg1JYOvLhP756boddFxpA==`. No npm installation, remote scripts or CDN access is needed at build time or at runtime.

For an upgrade, review [upstream security advisories](https://github.com/mozilla/pdf.js/security/advisories), verify the new package against the registry, replace these three files, and update the integrity records in `forge/reader.py` and this notice. Test the offline HTML on supported browsers using synthetic files, including an encrypted document, a document with no text and a document with non-Latin text. Keep the license accessible in the generated page.
