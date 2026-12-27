# Pulpermill

Pulpermill is a browser-based story-building tool. You define a story foundation, shape the next chapter, and use a language model to help write and evolve the story while you remain in control of the project.

## How it works

```mermaid
flowchart LR
    U[User] --> C[Story cards]
    C --> B[Browser project state]
    B -->|request| A[Python backend]
    A -->|prompt flow| M[Language model]
    M -->|structured result| A
    A -->|response| B
    B --> R[Review and commit]
    R --> N[Next chapter]
    N --> B
```

The browser owns the active project. It prepares requests, applies validation, reviews model results, commits accepted changes, and saves or exports the project. The backend runs individual operations and does not serve as the permanent story database.

## The user journey

```mermaid
flowchart LR
    P[Create or open a project] --> F[Fill and edit cards]
    F --> G[Resolve validation issues]
    G --> S[Start the story]
    S --> T[Plan a chapter]
    T --> W[Generate the chapter]
    W --> V[Review text and changes]
    V -->|continue| T
    V -->|regenerate or revise| T
    V --> E[Export]
```

The project is built from:

- **Style** — the intended voice and narrative qualities
- **Characters** — the people who may participate in the story
- **World** — places, objects, groups, rules, and terms
- **Entanglements** — relationships and holdings
- **Setup** — the protagonist, ordinary situation, disruption, and story length
- **Outline** — the beat for each chapter

After the story starts, the five foundation cards are locked. The outline remains the place where upcoming chapters are shaped.

## Running on your own computer

Needs Python 3.13 or newer. From the repository folder:

```bash
pip install -r pulpermill/backend/requirements.txt
python run_local.py --fake      # canned replies: no model, no GPU
```

In a second terminal, serve the page:

```bash
python -m http.server 8080 --bind 127.0.0.1 -d web
```

Open `http://127.0.0.1:8080` and enter `http://127.0.0.1:8000` in **Model connection**. The server answers only this computer. Projects saved on another copy of the page (such as the GitHub Pages one) are kept by the browser for that address: export and import them to move them.

For the real model, install a `llama-cpp-python` build that matches your GPU, put `mlabonne_gemma-3-27b-it-abliterated-Q6_K.gguf` in `model/`, and run `python run_local.py`. Nothing is downloaded. The model is split across two GPUs by default (`tensor_split` in `pulpermill/backend/config.py`). This has not yet been tried on local hardware.

Logs go to `output/`. The `--debug`, `--trace` and `--flow` logs hold story text. Other options: `--port` and `--token` (or `PULPERMILL_TOKEN`).

## Model-assisted operations

Pulpermill exposes six model-call types:

| Call | Purpose |
|---|---|
| `fill` | Fill card content from user-provided material |
| `judge` | Evaluate card content against model-dependent rules |
| `style_fit` | Check whether the protagonist and style fit together |
| `plan` | Propose the next chapter beat |
| `generate` | Write a chapter and extract its structured consequences |
| `finish` | Update the characters after the last chapter |

The browser may combine several internal prompt steps into one public operation. For example, `generate` writes the chapter, summarizes what happened, and proposes relationship changes before returning one result for review.

## Repository map

```text
web/                  Browser application and project state
pulpermill/schema/    Project and card definitions
pulpermill/contract.py
                      Browser/backend request boundary
pulpermill/backend/  HTTP server, jobs, execution, and result assembly
pulpermill/prompts/  Prompt material renderers and token budgets
pulpermill/prompter/ Model-facing flows and prompt construction
tests/                Automated verification
evals/                Evaluation inputs and tooling
```

## Documentation

The current documentation is being rebuilt as a set of focused, current-state references:

- [User guide](docs/user-guide.md) — the complete user workflow
- [Architecture](docs/architecture.md) — how the codebase is connected
- [Model calls](docs/model-calls.md) — public model operations and their results
- [Value flow](docs/value-flow.md) — how card values reach prompts and later chapters
- [Cards and schema](docs/cards-and-schema.md) — the project data model
- [Backend API](docs/backend-api.md) — the client/backend integration
- [Running and configuration](docs/running-and-configuration.md) — operating the application
- [Terminology](docs/terminology.md) — the current product vocabulary

## Current-state rule

The documentation describes the current implementation. When an older design note conflicts with the code, the current code and its tests are the source of truth.

## License

Pulpermill is licensed under the [GNU Affero General Public License, version 3](LICENSE), with one [additional attribution term](NOTICE).

You may use, change and share it. If you share it, or let others use a changed version over a network, you must make your source available under the same license, mark your changes and keep the credit to this repository.

The license does not cover the language model. No model is included here, and a model you add keeps its own terms (Gemma models are subject to [Google's Gemma terms](https://ai.google.dev/gemma/terms)).
