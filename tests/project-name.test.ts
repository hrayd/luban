import { expect, test } from "vitest";
import { projectName } from "../apps/web/project-name.js";
test("only duplicates include the shortest distinguishing parent", () => {
  const dirs = [
    "/x/a/会议",
    "/b/会议",
    "/y/a/会议",
    "/归档",
    "C:\\合同",
    "D:\\合同",
  ].map((cwd) => ({ cwd }));
  expect(dirs.map((d) => projectName(d.cwd, dirs))).toEqual([
    "x/a/会议",
    "b/会议",
    "y/a/会议",
    "归档",
    "C:/合同",
    "D:/合同",
  ]);
});
