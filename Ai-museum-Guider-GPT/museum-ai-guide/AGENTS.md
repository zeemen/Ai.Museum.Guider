# AI Coding Instructions

## Product goal
Build a museum AI guide that is fast, evidence-grounded, context-aware, interruptible, and natural to interact with.

## Non-negotiable boundaries
1. Context may only become canonical through the Context Resolver.
2. Knowledge retrieval never directly controls devices.
3. Agent skills never access databases directly; use gateways/tools.
4. Tools must be schema validated and permission checked.
5. UE5 consumes events/contracts; it must not parse prompts or own museum business logic.
6. Evidence states are fixed: CONFIRMED, PARTIAL, INFERRED, UNKNOWN, CONFLICT.
7. Production prompts live outside application source code.
8. Never bypass Tool Gateway with raw SQL, MQTT, shell, or arbitrary HTTP actions.

## Required task output
Every coding task should include:
- implementation
- tests
- relevant docs update
- changelog note when behavior changes

## Quality gates
- contract validation passes
- tests pass
- lint/type checks pass
- no secret committed
- architecture boundaries preserved
