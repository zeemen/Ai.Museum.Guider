# Architecture Rules

## Frozen product layers
1. Context: describes the current world state.
2. Knowledge + Evidence: describes what is true and why.
3. Agent + Skills + Tools: decides what to say/do.
4. Interaction Director: decides how/when the answer is presented.
5. UE5/Avatar/UI: presentation only.

## Key invariants
- Canonical Context is immutable per snapshot.
- Tool calls are business-level operations, never raw infrastructure commands.
- An UNKNOWN evidence result must not be upgraded into a factual answer by an LLM.
- Device actions are deny-by-default.
- Current exhibit and current space are canonical IDs, not display names.
