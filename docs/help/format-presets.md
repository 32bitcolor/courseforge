---
title: Format presets and block defaults
summary: Decide how new courses, microlearning and decks start, and how new blocks of each type look.
section: Building courses
order: 17
---

Like Rise's format presets, these let your team start every new piece of content the same way, so nobody has to redo the same settings each time.

## Format presets

Go to **Brand kits → Format presets**. There's a tab for each format: **Course**, **Microlearning** and **Training deck**. For each one you can set:

- **Theme:** the starter theme, light or dark mode, motion and text size.
- **Cover page** (the title slide for decks): layout, image, overlay and what it shows.
- **Navigation:** the menu type, scrolling or one block at a time, search, lesson numbers and more.
- **Lesson header** (courses and microlearning).
- **Entrance animations**, on or off.
- **Block defaults** (below).

![Format presets: a tab per format, each with its starting theme, cover, navigation and block defaults.](/help/format-presets.png "Format presets")

Anything left **Not set** keeps the normal setting. Choose **Save** to apply it, or **Reset to defaults** to clear the format's preset.

A preset applies when content is **created**: with **New course**, or by an AI assistant's `create_course`. It never changes content that already exists, and imports, translations and duplicates keep their own settings. When your organisation has a default brand kit, the kit still supplies colours, fonts and logo. The preset's mode and motion apply unless the kit locks them.

Owners choose who can change presets, **owners and editors** or **owners only**, at the bottom of the page. Everyone else can still see them.

## Block defaults

Block defaults decide how new blocks of a type start: their **variant** (for example a centred quote) and their **style** (background, width, space above and below, heading spacing, corners and entrance).

- **For one course:** open **Design** in the editor and scroll to **Block defaults**. Add a block type and choose its settings. Blocks you add from then on start that way.
- **Restyle what's there:** in the same place, **Apply to N existing blocks** gives the blocks already in the course the new defaults too. It's a single change, so one undo reverts it.
- **For every new course:** set block defaults in a format preset. New courses copy them, and each course can then change its own.

![Block defaults: quotes set to start as the oversized pull quote.](/help/block-defaults.png "Block defaults")

When an AI assistant adds blocks, defaults fill in only what it didn't choose: a variant or style it asks for wins.

## With an AI assistant

Assistants connected over MCP can use `get_format_presets` and `update_format_preset` for presets, and `get_block_defaults` and `set_block_defaults` (with `apply_to_existing`) for a course's block defaults.
