import { safeNext, signinPath } from "../returnTo";

test("only paths on this site are accepted", () => {
  expect(safeNext("/dataset-info?dataset_id=1")).toBe("/dataset-info?dataset_id=1");
  expect(safeNext("/file-preview?file_id=2&title=a")).toBe("/file-preview?file_id=2&title=a");
  expect(safeNext("https://evil.example.com")).toBeNull();
  expect(safeNext("//evil.example.com")).toBeNull();
  expect(safeNext("/\\evil.example.com")).toBeNull();
  expect(safeNext("javascript:alert(1)")).toBeNull();
  expect(safeNext("/a\nb")).toBeNull();
  expect(safeNext("")).toBeNull();
});

test("sign-in links carry the page to come back to", () => {
  expect(signinPath("/dataset-info?dataset_id=1")).toBe("/signin?next=%2Fdataset-info%3Fdataset_id%3D1");
  expect(signinPath("https://evil.example.com")).toBe("/signin");
});
