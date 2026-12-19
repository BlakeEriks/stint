# Quickstart: a client can have sub-clients

Signed in to local Stint (`pnpm dev`), on the seeded account.

1. **Clients**: under Northwind Trading press `+ Sub-client`. The form
   opens on a color Northwind doesn't use. Add "Cascade Outfitters", then a
   second, "Pinecrest Foods", with a rate of $165. Each is a band under
   Northwind; Byrne Studio and Meridian Labs look as they did, with their
   adds at the end of the section.
2. **Move a project**: open Warehouse dashboard, pick Cascade Outfitters
   under Northwind in Client, and save. It hangs under Cascade's band and
   says "from client". Move Rush: peak season fixes under Pinecrest: it
   keeps "own rate".
3. **Home**: start a timer on Warehouse dashboard. The dock's tag, today's
   entry, the week's bar, the month's strip and the timeline are Cascade's
   color, and the legend names Cascade Outfitters.
4. **The Mac app and the phone**: the running timer's pip is Cascade's
   color; the phone names Cascade Outfitters beside the project.
5. **New invoice** for Northwind: Show time as offers "By sub-client". The
   preview has a line for Cascade at $150, lines for Pinecrest at $165 and
   $195, and Northwind's own line last. The total matches By project. For
   Byrne Studio, "By sub-client" isn't offered.
6. **Archive** Pinecrest from its band: its projects leave the picker, its
   band shows Archived and Restore, and its time is still on Northwind's
   invoice.
7. **Export entries**: the CSV has a `Sub-client` column after `Client`.

The suites that prove it:

```bash
pnpm --filter @stint/core test
```

```bash
pnpm --filter @stint/web test
```

```bash
pnpm test:rls
```

```bash
pnpm --filter @stint/web test:stories
```
