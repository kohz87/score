# openai-compatible

**Made up, not recorded (unverified).** Written by hand from the types and schemas of the `@ai-sdk` package of this kind; no
real server sent any of it. `.sse` files are the bodies of a reply, `.json` files the bodies of an error answer or of the model
list; `shared.ts` in `apps/server/test/score/providers/` says with which status each is sent.

The owner records real ones with `scripts/record-provider-fixture.mjs`, as `recorded-<case>` beside these.
