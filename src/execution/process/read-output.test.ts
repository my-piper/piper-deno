import { assertEquals } from "@std/assert";
import { LOADED_LINE } from "../common.ts";
import { readOutput } from "./executor.ts";

function streamOf(...chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return ReadableStream.from(chunks.map((c) => encoder.encode(c)));
}

Deno.test("readOutput - reports the loaded line and drops it", async () => {
  let loaded = 0;
  const result = '{"type":"success","result":1}\n';

  const output = await readOutput(
    streamOf(LOADED_LINE.slice(0, 5), LOADED_LINE.slice(5) + "\n", result),
    () => loaded++,
  );

  assertEquals(loaded, 1);
  assertEquals(output, result);
});

Deno.test("readOutput - an output without the loaded line is kept whole", async () => {
  let loaded = 0;
  const error = '{"type":"error","error":"boom"}\n';

  const output = await readOutput(streamOf(error), () => loaded++);

  assertEquals(loaded, 0);
  assertEquals(output, error);
});
