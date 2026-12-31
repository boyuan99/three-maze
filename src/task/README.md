# The task engine

It runs the task of an experiment file ([its form](../../docs/scene-designer.md#format-10-in-one-page)): in the motion worker during a session, and in the scene designer's walk mode and rehearsals. It has no clock, no page and no physics engine: the same samples always give the same log.

| File | What is in it |
|---|---|
| `engine.ts` | the state machine: states, transitions, timers, trials, the switch to another world, an operator's actions, the settings that wait for the next trial and the buttons they press, the end. Its head says in which order things happen at a sample. What concerns the animal or the picture it asks of a `TaskHost` |
| `coreTask.ts` | this host on the motion core, as a session and walk mode have it; it moves the sides of zones that follow a setting |
| `worlds.ts` | the mover and the zones of the world that the animal is in |
| `counts.ts` | the variables that count over the last trials: which trials one looks back on, and what number they make |
| `actions.ts` | what can be wrong with an action, each thing in one sentence |

## Another action

The format has twelve names for actions, as many as [ADR-0002](../../docs/adr/0002-task-engine-location.md) allows; three of them, `setCue`, `setGain` and `emit`, are only reserved. So a new action is one of these three, or another form of one that is there. For more, the decision has to change first.

1. Its name, an example and the version of the format that brings it: `schema/vocabulary.json`, then `npm run vocabulary`.
2. Its form: `action` in `schema/experiment-v1.schema.json`, `Action` in `src/experiment/types.ts`, `FORMS` in `actions.ts`.
3. What it does: `action()` in `engine.ts`, and `coreTask.ts` if it moves the animal or changes the picture.
4. Its record: `linkTaskEvent()` in `src/motion/link.ts`; its event in `protocol/v1/event.schema.json`, then `npm run protocol:types`, and in `TASK_EVENTS` of `threemaze/record/formats.py`. An operator has it by `protocol/v1/command.schema.json`.
5. The scene designer: its words and its line in the menu, `words.ts` and `catalogue.ts` in `src/designer/task/`; its fields, `src/designer/ui/task/fields/ActionRow.vue`.

`npm run typecheck`, `npm test` and the backend tests name what is still missing, all but the fields.
