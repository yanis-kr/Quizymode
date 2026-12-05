# Study guide extraction fixtures

`password-protected.docx` and `password-protected.pptx` contain a short synthetic note about evaporation. They were authored with python-docx 1.2.0 and python-pptx 1.0.2 and saved with Office Agile encryption using msoffcrypto-tool 6.1.0 and the public fixture password `ordinary-test-password`. Decrypting with msoffcrypto-tool verified that each file contains its original Open XML package.

`empty-compound.cfb` is a synthetic version 3 compound container with an empty root directory. `olefile` 0.47 confirmed it has no streams.

`legacy-empty.doc` and `legacy-empty.ppt` are the Apache POI `test-data/document/empty.doc` and `test-data/slideshow/empty.ppt` test fixtures at commit `2915fbea02307270f9137d678ffaa79343f97f18`, used under the [Apache License 2.0](https://github.com/apache/poi/blob/2915fbea02307270f9137d678ffaa79343f97f18/legal/LICENSE). See `APACHE-POI-LICENSE.txt` and `APACHE-POI-NOTICE.txt`.
