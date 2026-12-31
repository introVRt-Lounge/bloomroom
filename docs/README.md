# Documentation

These files are the [how-to site](https://introvrt-lounge.github.io/bloomroom/) and the reference pages, and read on GitHub too. Start with [architecture](architecture.md).

The site uses [VitePress](https://vitepress.dev): it takes the Markdown and relative links already here, has search built in, and is a Node tool like the app. Material for MkDocs is past its maintenance window, Docusaurus wants React pages and more configuration, and Starlight needs front matter on every page.

```bash
cd docs
npm install
npm run dev      # preview
npm run build    # what CI runs; fails on a dead link
```
