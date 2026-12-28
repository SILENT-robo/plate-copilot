# Documentation

`index.html` is the source and `plate-copilot-documentation.pdf` is made from it. Update both with every release: the version and tests at the top, the changed sections, the screenshots in `figures/`, and the Changes table.

Make the PDF with any Chromium browser:

    msedge --headless --no-pdf-header-footer --print-to-pdf=plate-copilot-documentation.pdf index.html

This replaces `docs/latex`, which describes the version before the redesign.
