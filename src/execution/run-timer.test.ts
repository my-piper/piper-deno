import { assertEquals } from "@std/assert";
import { FakeTime } from "@std/testing/time";
import { runTimer } from "./common.ts";

function timerWith(time: { load: number; run: number }) {
  const fired: string[] = [];
  const timer = runTimer({
    loadMs: time.load,
    runMs: time.run,
    onLoadTimeout: () => fired.push("load"),
    onRunTimeout: () => fired.push("run"),
  });
  return { timer, fired };
}

Deno.test("runTimer - a run that does not load fails on the load limit", () => {
  using time = new FakeTime();
  const { fired } = timerWith({ load: 1000, run: 100 });

  time.tick(999);
  const early = [...fired];
  time.tick(1);

  assertEquals(early, []);
  assertEquals(fired, ["load"]);
});

Deno.test("runTimer - the run limit starts when the script loaded", () => {
  using time = new FakeTime();
  const { timer, fired } = timerWith({ load: 1000, run: 100 });

  time.tick(900);
  timer.loaded();
  time.tick(99);
  const early = [...fired];
  time.tick(1);
  time.tick(5000);

  assertEquals(early, []);
  assertEquals(fired, ["run"]);
});

Deno.test("runTimer - nothing fires once cleared", () => {
  using time = new FakeTime();
  const { timer, fired } = timerWith({ load: 1000, run: 100 });

  timer.loaded();
  timer.clear();
  timer.loaded();
  time.tick(5000);

  assertEquals(fired, []);
});
