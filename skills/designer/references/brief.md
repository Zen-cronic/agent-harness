# The design brief

A brief-only request ends at `BRIEF_READY` and does not authorize implementation.

## Ground the direction

1. Read the product's purpose, audience, primary task, existing surfaces and constraints.
2. Run the interview in `interview.md` at the recorded depth, reusing earlier answers.
3. Collect domain evidence: the artefacts users handle, the environment of the task, real brand colours, the words the industry uses. Name each source. Screenshots the user supplies are inputs too; note what quality they show, never a layout to copy.
4. Explore a few short directions when taste is open, then sharpen the user's favourite. When the direction is chosen, refine it instead of reopening it.
5. Choose palette and type with `palette.md`: 3 to 4 domain-derived options with hex values, contrast results and why each is not an AI default. The user picks.
6. Choose a component foundation. Keep an existing system unless the task calls for a new one. Components support the identity; they do not dictate it.
7. Write the brief. Visual quality stays unverified until a rendered screen is inspected.

## Template

```markdown
# <Product> design brief
Audience and primary task:
Intended feeling; likes and dislikes:
Interview depth and decisions (user / delegated / assumed):
Chosen direction; alternatives rejected and why:

Domain evidence:
| Source (artefact, brand, environment) | What it gives us (colour, shape, motion, word) | How we use it |
| ... | ... | ... |

Component foundation and why:
Signature idea: the memorable move and how it serves the task.
Supporting elements: how they keep the signature readable.

Palette: chosen option, its sources, contrast results, why it is not an AI default.
Tokens: semantic colour pairs, font families and roles, type scale, spacing scale,
radii, borders and shadows, motion timing and easing.

Composition: hierarchy, grid, density, focal point, navigation, desktop and mobile
behaviour, content order, long-content behaviour.
Component inventory: the requested surfaces, with realistic copy and data.
Vocabulary: everyday terms for each label, state and section (cold-reader.md).
States: empty, loading, error, recovery, success, disabled, focus.
Motion: transitions and micro-interactions with duration, easing, trigger and
reduced-motion fallback.
Assets: image or motion purpose, placement, how it is made, fallback.
Accessibility and performance constraints:
Proof plan: routes, viewports, key interactions, screenshot states.
Build prompt: identity + task + composition + constraints + proof, in a few lines.
```

Spend boldness deliberately. A strong focal idea helps, but no single palette, font, theme or layout is mandatory, and native typography can be exactly right. The standing exception is the AI-default list in `palette.md`: presumed wrong until domain evidence or an explicit user choice justifies it.
