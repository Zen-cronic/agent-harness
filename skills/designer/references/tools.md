# Designer tools and preflight

The core workflow needs rendered screenshots, image inspection, implementation tools and a fresh critic context. Image and video generation are optional, chosen for a concrete design purpose. Check each capability before relying on it, and record what is available in the run record.

## Capability matrix

| Capability | Route | Verify before relying on it | Fallback |
|---|---|---|---|
| Contrast checks | A short `node` or `python3` WCAG ratio script, or a browser accessibility checker | Compute each token pair from `palette.md` and record the ratio | Any reliable checker. Never by eye |
| Rendered screenshots | Playwright, a browser MCP, or headless Chrome (`--headless=new --screenshot=shot.png --window-size=1440,2000`) | Open the preview, capture, and confirm the inspecting agent can see the image | Screenshots the user supplies. A DOM snapshot cannot show visual quality |
| Image inspection | The harness's image-aware file reader | View one image in the intended critic context | Hand the image to a fresh multimodal session. Never score an unseen image |
| Independent critic | The `design-critic` agent, or another fresh isolated session | It receives only the permitted images and prompt | Sequential fresh sessions. Else `INLINE_DEGRADED`, and do not claim independence |
| Image generation | The harness's built-in image tool, or an image API such as fal | Authentication, cost, output download, input-image support | Approved existing assets, or a static mock |
| Video generation | A provider API such as fal, plus `ffmpeg` and `ffprobe` locally | The exact model's inputs, price, first and last frame controls, matting | CSS, Canvas or WebGL motion, an approved clip, or a still |

## fal (images and video)

Checked against fal's docs on 2026-11-29. Re-check the model page before a paid run: inputs and prices are per model.

- **Queue API:** submit with `POST https://queue.fal.run/{model_id}`. Poll `.../requests/{request_id}/status`. Fetch the result from `.../requests/{request_id}`. Add `?fal_webhook=<url>` to get a callback. `https://fal.run/{model_id}` is the synchronous host. Docs: https://fal.ai/docs/documentation/model-apis/inference/queue
- **Auth:** header `Authorization: Key $FAL_KEY`. Keep `FAL_KEY` in the environment. In a browser, go through `@fal-ai/server-proxy`, never ship the key.
- **Clients:** `npm install @fal-ai/client` then `fal.subscribe("<model_id>", { input: {...} })`. `pip install fal-client` (inside the project's environment, for example `poetry add fal-client`) then `fal_client.subscribe(...)`. Both read `FAL_KEY`. Docs: https://fal.ai/docs/documentation/model-apis/inference/client-setup
- **Schemas are per model.** Read the model page before building a request: https://fal.ai/docs/documentation/model-apis/model-arguments
- **Text-to-image models listed on fal at the time of writing** (model pages at `https://fal.ai/models/<id>`): `google/nano-banana-2.1` (general default), `fal-ai/flux-2-pro`, `openai/gpt-image-2` (exact typography), `fal-ai/flux/schnell` (fast drafts). Older ids such as `fal-ai/nano-banana` are marked superseded. Model lists change quickly. Check before using.
- **Cost control:** record the request id before polling, so a timeout never triggers a second paid generation. Cap the number of calls in the run record.

## Optional additions

When a tool needs installing, credentials or spending beyond what the user approved, finish the asset plan first and present that exact addition. Continue the rest of the design work meanwhile. Do not install a connector just because it exists.
