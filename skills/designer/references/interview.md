# User interview: from medium to high detail

A fuzzy vision produces a look-alike product. Interview the user in rounds before committing a direction, so the brief carries their taste and not the model's defaults. Run it at the start, and again before the identity step when gaps remain.

## Depth setting

Record `interview_depth` in the checkpoint:

- `quick`: one short round of the medium questions most likely to change the direction (usually mood, likes and dislikes, colour temperature, motion appetite).
- `medium`: the full medium round only.
- `high` (default progression): the medium round, then the high round once the overall direction is settled.

The user can change depth at any time. "Stop" ends the interview and you proceed with recorded answers plus stated assumptions. "Go deeper" moves to the next round or expands a topic. "Skip" or "skip <topic>" drops that question. Note it as delegated. When the user delegates, choose, say what you assumed, and move on.

## How to ask

- Reuse first. Read the checkpoint, brief, state, and prior conversation. Do not re-ask anything already answered or approved. Show what you are carrying forward in one line.
- Ask in rounds of about 4 to 7 questions, grouped, each with 2 to 4 concrete options plus "other" or "you choose". Show inspected references (screens, sites, motion clips), quick sketches, screenshots the user supplied, or palette options next to the question whenever a picture answers faster than words.
- Translate vague answers into visible choices and read them back ("calm, not sleepy" becomes generous spacing, low-saturation surfaces, one strong accent, 150 to 200 ms transitions).
- Keep working on reference inspection and the domain evidence (artefacts, real brand colours, the task's environment) while answers are pending.

## Medium round: the overall app

1. Mood and feeling: three words it should feel like, and one it must not.
2. Density: spacious and editorial, balanced, or dense and tool-like.
3. Likes, dislikes and references: products or sites the user likes or dislikes, and what exactly about each (a quality to aim for, not a site to copy).
4. Colour temperature and value: warm, cool, or neutral. Light, dark, or both. Quiet or saturated. Hand off to `palette.md` for options.
5. Type character: geometric, humanist, grotesk, serif, mono, or mixed. Formal or casual.
6. Motion appetite: none or minimal, functional (feedback and state changes only), or expressive (signature transitions, scroll choreography).

## High round: elements and behaviour

1. Key components: navigation, primary action, cards or rows, tables, forms, charts, modals. The one component that carries the product.
2. States: hover, active, focus, selected, disabled, loading, and success treatment.
3. Micro-interactions: button press, toggles, drag, copy, inline validation, toasts.
4. Transitions: page and view changes, panel open and close, list insert and remove. Timing (for example 120 to 200 ms for UI, 250 to 400 ms for view changes) and easing (standard ease-out, spring, or linear for progress). Reduced-motion behaviour.
5. Empty, error, and edge states: first-run empty state, no results, offline, failed request, partial data, very long content.
6. Iconography: outline or filled, stroke weight, a named set or custom, icon-only or labelled.
7. Imagery: photography, illustration, generated art, data visuals, or none. Subject and treatment.

## Record

Write answers into the checkpoint's `Interview` section and carry the decisions into the brief: mood, density, likes and dislikes, palette choice, type, motion spec, component and state notes. Mark each item as `user`, `delegated`, or `assumed`, so a later session reuses it instead of asking again.
