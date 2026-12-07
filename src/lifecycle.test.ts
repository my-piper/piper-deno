import { assertEquals } from "@std/assert";
import { FakeTime } from "@std/testing/time";
import { Lifecycle, warmUpImports } from "./lifecycle.ts";

Deno.test("Lifecycle - ready only after the warm-up and until draining", async () => {
  const lifecycle = new Lifecycle();

  const cold = lifecycle.ready;
  lifecycle.warmedUp();
  const warm = lifecycle.ready;
  await lifecycle.drain(1000);

  assertEquals([cold, warm, lifecycle.ready], [false, true, false]);
  assertEquals(lifecycle.draining, true);
});

Deno.test("Lifecycle - drain waits for the runs in flight", async () => {
  const lifecycle = new Lifecycle();
  const finish = Promise.withResolvers<void>();
  const order: string[] = [];
  const run = lifecycle.track(async () => {
    await finish.promise;
    order.push("run finished");
  });

  const drained = lifecycle.drain(60_000).then(() => order.push("drained"));
  const inFlight = lifecycle.inFlight;
  finish.resolve();
  await Promise.all([run, drained]);

  assertEquals(inFlight, 1);
  assertEquals(order, ["run finished", "drained"]);
});

Deno.test("Lifecycle - drain gives up after its timeout", async () => {
  using time = new FakeTime();
  const lifecycle = new Lifecycle();
  lifecycle.track(() => new Promise(() => {}));
  let drained = false;

  lifecycle.drain(1000).then(() => (drained = true));
  await time.tickAsync(999);
  const early = drained;
  await time.tickAsync(1);

  assertEquals([early, drained], [false, true]);
});

Deno.test("warmUpImports - splits a comma-separated list", () => {
  assertEquals(warmUpImports(undefined), []);
  assertEquals(warmUpImports(""), []);
  assertEquals(
    warmUpImports(" http://registry:8085/core/2/node.js , sharp,"),
    ["http://registry:8085/core/2/node.js", "sharp"],
  );
});
