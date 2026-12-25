# Model calls

Pulpermill exposes six public model-call types. A public call is the operation the browser requests. Some calls contain several internal prompt steps, but those steps are not separate browser API operations.

## The six calls at a glance

```mermaid
flowchart LR
    U[User or browser action] --> F[fill]
    U --> J[judge]
    U --> S[style_fit]
    U --> P[plan]
    U --> G[generate]
    U --> E[finish]

    F --> FC[Card content]
    J --> JR[Rule judgments]
    S --> SR[Style-fit result]
    P --> PR[Chapter beat]
    G --> GR[Chapter and consequences]
    E --> ER[Updated characters]
```

| Call | Purpose | Main result |
|---|---|---|
| `fill` | Turn user material into card content | Proposed card values |
| `judge` | Evaluate content against model-dependent rules | Rule judgments and issues |
| `style_fit` | Evaluate the protagonist/style combination | Style-fit judgment |
| `route` | Decide, once, which tie and which rule or object each remaining chapter is built on, and its role | One pick per chapter |
| `plan` | Propose the next chapter beat | Structured beat |
| `generate` | Write a chapter and extract its consequences | Chapter text, event summary, and shifts |
| `finish` | Update the characters after the last chapter | Changed fields per character |

The browser validates and applies results. The model does not directly edit the project.

## `fill`

### What it does

`fill` proposes values for a card from user-provided material such as notes or an example chapter. It can use existing project context when the card depends on information already established elsewhere.

### Typical path

```mermaid
flowchart LR
    A[User notes or example chapter] --> B[fill request]
    B --> C[Card-specific prompt]
    C --> D[Model proposes values]
    D --> E[Browser validates result]
    E --> F[User reviews and applies]
```

### Result

The result contains proposed values for the requested card or item. References to existing project items must resolve to the browser’s project data before the result can be applied.

### Project effect

`fill` proposes content. The browser decides whether to apply it to the card.

## `judge`

### What it does

`judge` handles validation rules that require model judgment rather than a deterministic code check. It evaluates existing card content against the relevant rule prompt.

### Typical path

```mermaid
flowchart LR
    A[Card values] --> B[judge request]
    B --> C[Rule-specific prompt]
    C --> D[Model judgment]
    D --> E[Browser displays issue or confirmation]
```

### Result

The result reports the outcome of the requested model-dependent checks. It supplements structural validation; it does not replace required-field, type, reference, or other code-level checks.

### Project effect

`judge` reports issues or confirmations. It does not change the card automatically.

## `style_fit`

### What it does

`style_fit` evaluates whether the selected protagonist fits the project’s style and story foundation.

### Typical path

```mermaid
flowchart LR
    A[Style and protagonist] --> B[style_fit request]
    B --> C[Compatibility prompt]
    C --> D[Model judgment]
    D --> E[Story-start gate]
```

### Result

The result provides the style-fit judgment used by the story-start flow.

### Project effect

The result helps the browser decide whether the story-start gate can proceed. It does not rewrite the style or protagonist.

## `route`

`route` looks at the whole remaining story at once. For every chapter from the first unplanned one to the last it picks the tie (the spotlight) and the rule or object (the pressure) the chapter is built on, a role (`setup`, `escalate`, `turn`, `payoff` or `climax`) and a note of about 200 characters. The model answers by number from numbered lists; the browser maps the numbers back to ids. The reply must cover every chapter in order, and the last chapter must be a `payoff` or `climax`.

The browser lands the picks as skeleton beats (tie, pressure, role, note; no aim or plan). Chapters that already have a plan are left alone. Later `plan` requests carry this chapter and the next three as `route`, and `generate` carries the next chapter as `next_route`, which the writer prompt does not use. This chapter's note is in the brainstorm task (all three ideas carry it out) and the plan task (the four points carry it out), and a squeeze keeps it there; the decider does not see the role or the note. With no route, the `plan` prompts are unchanged.

## `plan`

### What it does

`plan` proposes the next chapter’s structured beat from the effective project state and the chapter context selected by the browser.

The beat can include:

- Chapter number
- Location
- Time
- Cast
- Spotlight
- Pressure
- Aim
- Plan
- Intended outcome

### Planning path

```mermaid
flowchart LR
    A[Effective project state] --> C[Selected chapter context]
    B[Earlier beats and events] --> C
    C --> D[plan request]
    D --> E[Internal planning flow]
    E --> F[Structured beat]
    F --> G[Browser review]
```

The browser reduces the project context before sending it. The model receives the material selected for planning, not necessarily every item in the project.

### Internal steps

The configured prompter may use several internal planning steps, such as brainstorming, selection, decision, or labeling. These are implementation details inside the public `plan` operation.

A routed chapter (its beat carries a role, a tie and a pressure) never runs `select`: the route's pick stands, whether the chapter is planned by Run all or by the Plan button. An unrouted chapter runs `select` first, which picks three combinations. After the decider, the plan holds the one chosen idea and builds on it; without a decider, it chooses among the ideas (or the combinations, when there is no brainstorm). Each step reads only the card values its task uses (see `value-flow.md`).

### Project effect

The beat becomes part of the browser’s outline only when the browser accepts or applies it.

## `generate`

### What it does

`generate` develops an accepted or selected beat into a chapter and extracts structured information needed for continuity.

### Generation path

```mermaid
flowchart TD
    A[Effective project state and beat] --> B[generate request]
    B --> C[write]
    C --> D[Chapter prose]
    D --> E[events]
    E --> F[What happened and what changed]
    F --> G[shifts]
    G --> H[Proposed relationship changes]
    D --> I[Browser review]
    F --> I
    H --> I
    I --> J[Accepted chapter result]
```

### Internal steps

The current generation flow contains:

1. **`write`** — produces the chapter prose.
2. **`events`** — extracts what happened and what changed.
3. **`shifts`** — proposes applicable relationship changes.

These are internal steps of `generate`, not separate public calls.

### Result

The response can contain:

- Chapter text
- A summary of what happened
- A summary of what changed
- Proposed shifts to supported relationship state

### Project effect

The browser validates the result and decides whether to commit the chapter, event summary, and shifts. Accepted shifts contribute to the effective state used by later chapters.

## `finish`

### What it does

`finish` brings the characters up to date after the last chapter. **Export → Next project** calls it.

It runs one step per character. Each step reads the protagonist, the opening, every chapter's event record and that one character's card, never a chapter's text. It returns only the fields the story changed: a single-value field as its new value, a list (wants, values, behaviors) as the whole new list. Name, age, sex and appearance never change, and the World is not touched.

A step has two attempts. If neither is usable, that character is listed as failed, their card stays as it was, and the page says so.

```mermaid
flowchart LR
    A[Export next project] --> B[finish: one step per character]
    B --> C[Browser applies the changes to a copy]
    C --> D[New project file]
```

A stopped or failed call downloads nothing, and the open project is never changed.

## Public calls versus internal steps

```mermaid
flowchart TB
    A[Browser request] --> B{Public call}
    B -->|fill| C[One card-fill flow]
    B -->|judge| D[One judgment flow]
    B -->|style_fit| E[One style-fit flow]
    B -->|plan| F[Planning flow]
    B -->|generate| G[write → events → shifts]
    B -->|finish| H[Finishing flow]

    F --> F1[May contain internal planning steps]
```

The public call names are the stable integration surface. Internal step names describe how a configured prompter performs the operation.

## Common call lifecycle

```mermaid
flowchart LR
    A[Build request] --> B[Validate request]
    B --> C[Prepare prompt]
    C --> D[Fit prompt and response room]
    D --> E[Run model]
    E --> F[Parse result]
    F --> G[Validate references and output]
    G --> H[Return response]
    H --> I[Browser reviews or applies]
```

The runner handles shared execution concerns such as prompt fitting, retries, cancellation, progress, language checks, and response handling. Call-specific flows provide the prompts and result structures.

## Operations that are not model calls

The backend also supports job-management operations. They control execution but do not ask the language model to generate story content.

| Operation | Purpose |
|---|---|
| `status` | Check backend or current job status |
| `job` | Retrieve the state or result associated with a running operation |
| `cancel` | Request cancellation of a running operation |

```mermaid
stateDiagram-v2
    [*] --> submitted
    submitted --> running
    running --> completed
    running --> failed
    running --> cancelled
    submitted --> cancelled
```

These operations are part of the request lifecycle around a model call:

```text
submit model call → observe status → receive result
                              ↘ cancel if needed
```

## Who decides what

| Decision | Code | Model |
|---|---:|---:|
| Whether the request has the correct shape | Yes | No |
| Which project records are selected | Yes | No |
| Which cast and context are sent | Yes | No |
| What card content to propose | No | Yes |
| Whether a model-dependent rule appears satisfied | No | Yes |
| What the next beat should be | No | Yes |
| How the chapter is written | No | Yes |
| What happened in the generated chapter | No | Yes |
| Which supported relationship changes to propose | No | Yes |
| Whether a result becomes project state | Yes | No |
| Whether a job is cancelled | Yes | No |

The model supplies proposals and judgments within the requested operation. The browser and backend enforce the contract and the browser remains the authority for project state.
