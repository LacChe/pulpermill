# Pulpermill

<img src="docs/media/banner.png" alt="Notes become cards, a plan and printed pages, then break back into new cards: Notes, Load, Plan, Mill, Repulp." width="100%">

<p align="center"><img src="docs/media/demo.gif" alt="A character note becomes story cards, the cards become six chapters, and the chapters feed a new cast for the next story." width="640"></p>

<p align="center"><strong>Load your story cards. Plan it, mill it, then repulp it into the next one.</strong></p>

<img src="docs/media/loop.png" alt="A cycle: cards go into a small machine, become chapters, and come back as changed cards." align="right" width="38%">

Pulpermill turns story cards into stories, and stories back into cards. Your characters don’t leave a story the way they went in. Take them into the next one, swap some cards around, and see what happens. A local LLM does the writing, one chapter at a time.

1. **Load:** describe your style, characters, world and relationships, then set up the opening.
2. **Plan:** shape each chapter before it’s written.
3. **Mill:** the model writes it and tracks what changed.
4. **Repulp:** finish the story, choose Export → Next project to keep your changed characters, swap other cards and start again.

[Try it in your browser](https://lacche.github.io/pulpermill/). The demo uses a built-in mock model, so it needs no setup or GPU. Its replies are samples, not real writing.

<br clear="right">

## Inside the mill

Here is what keeps the cycle turning.

### Ground it

<img src="docs/media/card-to-prompt.png" alt="Values from a character card flow into the slots of a prompt." align="right" width="42%">

Every chapter starts from your story cards: style, characters, world, relationships and setup. Prompt templates turn those values into clear instructions and context, so the model works from your material. Short on time? Paste in notes or a sample chapter and let the model fill a card for you.

<br clear="right">

### Engineer the context

More context isn’t always better. Each step gets the parts it needs for its job, within a token budget. When things get tight, Pulpermill compresses the context by trimming material before the model runs.

### Chain the calls

<p align="center"><img src="docs/media/pipeline.png" alt="Four stations on a conveyor: Route, Plan, Generate and Finish." width="90%"></p>

One giant prompt would have to do everything at once. Pulpermill splits the work into an orchestrated workflow, where code decides what runs next.

- **Route** maps the arc across the remaining chapters.
- **Plan** brainstorms three directions, and a separate judging step picks one.
- **Generate** writes the chapter, records what happened and proposes relationship changes.
- **Finish** updates your characters after the last chapter. Plan and Generate repeat for every chapter.

Repetition control labels each chapter’s shape, so new ideas can be checked against recent ones.

### Remember what happened

A rivalry that thaws in one chapter should stay thawed in the next. Accepted changes become part of the story state, and later chapters are planned and written from it. Your original cards stay as they were.

### Keep the model on the rails

<img src="docs/media/guardrails.png" alt="One machine shapes loose text into a form, and another inspects the result." align="right" width="42%">

- **Structured outputs:** grammar-constrained decoding forces JSON replies into the expected shape.
- **Validation and retries:** a bad reply gets another try.
- **Reference checks:** the model can only point to items it was given.
- **LLM-as-judge:** model checks catch card problems and style mismatches.
- **Language check:** the story should come out in the language you asked for.

<br clear="right">

### Stay in charge

<img src="docs/media/review-and-run-all.png" alt="A person stamps a page at a desk while more pages wait behind." align="right" width="42%">

Plan and write one chapter at a time, and review or redo as you go. Or press **Run all** to plan, write and save every remaining chapter without stopping. Export the finished story as Markdown, or export your cards to reuse. The app speaks English and Chinese.

<br clear="right">

## Run it yourself

You need Python 3.13 or newer. From the repository folder:

```bash
pip install -r pulpermill/backend/requirements.txt
python run_local.py --fake
```

In a second terminal:

```bash
python -m http.server 8080 --bind 127.0.0.1 -d web
```

Open `http://127.0.0.1:8080` and enter `http://127.0.0.1:8000` under **Model connection**.

For real local inference, install a `llama-cpp-python` build for your GPU and put the model file in `model/`, then run `python run_local.py`. The default setup splits the model across two GPUs, and it hasn’t been tested on local hardware yet. The exact model file is named in the [Technical overview](docs/technical-overview.md), and Kaggle setup is covered in [Running and configuration](docs/running-and-configuration.md).

## Under the hood

Your project lives in the browser. A Python backend runs one model call at a time through llama.cpp. Run logs are built in, with optional traces of every prompt and reply. Automated tests and card-filling evals help keep changes honest.

- [Technical overview](docs/technical-overview.md)
- [User guide](docs/user-guide.md)
- [Architecture](docs/architecture.md)
- [Model calls](docs/model-calls.md)
- [Value flow](docs/value-flow.md)
- [Cards and schema](docs/cards-and-schema.md)
- [Backend API](docs/backend-api.md)
- [Terminology](docs/terminology.md)

## License

[AGPL-3.0](LICENSE), copyright in [NOTICE](NOTICE). Language models are not covered and keep their own terms.
