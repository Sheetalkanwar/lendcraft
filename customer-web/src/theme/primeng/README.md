# Theme / PrimeNG

LendCraft PrimeNG preset built on Aura via `definePreset`.

## File

- `lendcraft-preset.ts` — brand-aligned tokens for primary, surfaces, form fields, buttons, cards, chips, tags

## Wiring

Registered in `src/app/app.config.ts` through `providePrimeNG({ theme: { preset: LendCraftPreset } })`.

## Brand mapping

| Design System | PrimeNG |
|---------------|---------|
| Primary `#0d3b3e` | `semantic.primary` + button primary |
| Primary Hover `#092a2c` | `primary.hoverColor` |
| Secondary `#2dd4bf` | button secondary |
| Background `#F8FAFC` | surface 50 |
| Surface `#FFFFFF` | surface 0 |
| Border `#E5E7EB` | formField / content border |
| Text `#111827` / `#6B7280` | text tokens |
