if (process.env.RDFZ_LESSON_ID) {
  await import("./lesson-platform.mjs");
} else {
  await import("./index.ts");
}
