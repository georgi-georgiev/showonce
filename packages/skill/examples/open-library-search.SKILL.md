---
name: open-library-search-book
description: Search Open Library by title and open the first matching book page.
---

# Open Library: find a book by title

Searches openlibrary.org for a title and opens the top result. Vary only `title`.

```yaml skill
version: 1
allowedOrigins: ["https://openlibrary.org"]
params:
  - name: title
    type: string
    description: Book title to search for
    example: Dune
steps:
  - id: s1
    action: navigate
    description: Open Open Library home
    url: https://openlibrary.org/
  - id: s2
    action: click
    description: Open the search box (the header search opens a modal)
    target: { role: button, name: Search }
    optional: true
  - id: s3
    action: type
    description: Type the title into the search box (inside a shadow root)
    target: { role: searchbox, name: Search }
    value: "{{title}}"
  - id: s4
    action: press
    description: Submit the search
    value: Enter
  - id: s5
    action: click
    description: Open the first result
    target: { role: link, href: /works/, nth: 0 }
checkpoints:
  - id: c1
    after: s4
    description: Results page shows the searched title
    assert: { kind: text_visible, text: "{{title}}" }
  - id: c2
    after: s5
    description: Landed on a book page
    assert: { kind: url_matches, pattern: "/works/OL" }
```
