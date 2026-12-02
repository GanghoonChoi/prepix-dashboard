import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { account, api, fixture, invite, join, json, open, team } from "./helpers";

test("a team's home waits for payment, then shows the owner every project; an external viewer sees only theirs", async ({ browser, request }) => {
  test.setTimeout(120_000);
  const owner = await account(request, "home-owner");
  const lead = await account(request, "home-other-lead");
  const external = await account(request, "home-client");
  const id = await team(request, owner, "팀 홈 실제 인수");
  const endpoint = `${api}/v2/workspaces/${id}/b2b`;
  const base = `/dashboard/workspaces/${id}`;

  const O = await open(browser, owner, base);
  await expect(O.page.getByText("첫 이용권 반영 전에는 이용기간이 시작되지 않습니다.")).toBeVisible();

  fixture("b2b-paid-test-fixture.cjs", { workspaceId: id, action: "purchase", target: "initial" });
  const own = (
    await json(request.post(`${endpoint}/projects`, { headers: owner.headers, data: { requestKey: randomUUID(), name: "홈에서 여는 내 프로젝트" } }))
  ).project.id as string;
  join(id, lead);
  await json(
    request.post(`${endpoint}/projects`, {
      headers: lead.headers,
      data: { requestKey: randomUUID(), name: "홈에서 숨겨야 할 다른 프로젝트", visibility: "private" },
    }),
  );
  await invite(request, owner, id, own, external, "external", "reviewer");
  // An upload begun and not finished: the home lists it as a transfer.
  const source = await request.post(`${endpoint}/projects/${own}/uploads`, {
    headers: owner.headers,
    data: {
      requestKey: randomUUID(),
      name: "내 원본 전송 준비.wav",
      kind: "original",
      size: 16044,
      sha256: "a".repeat(64),
      scope: "uploader_and_steward",
    },
  });
  expect(source.status(), await source.text()).toBe(201);

  await O.page.reload();
  const projects = O.page.getByRole("region", { name: "프로젝트", exact: true });
  await expect(projects.getByRole("link", { name: /홈에서 여는 내 프로젝트/ })).toBeVisible();
  // The owner sees every project of the team, private ones too.
  await expect(projects.getByRole("link", { name: /홈에서 숨겨야 할 다른 프로젝트/ })).toBeVisible();
  await O.page.getByRole("link", { name: /내 원본 전송 준비.wav/ }).click();
  await expect(O.page).toHaveURL(new RegExp(`${base}/projects/${own}/files`));
  await expect(O.page.getByRole("heading", { name: "프로젝트 자료", exact: true })).toBeVisible();

  // A viewer has no team home: it opens on the projects shared with them.
  const E = await open(browser, external, base);
  await E.page.waitForURL((url) => url.pathname === `${base}/projects`);
  await expect(E.page.getByRole("link", { name: /홈에서 여는 내 프로젝트/ })).toBeVisible();
  await expect(E.page.getByText("홈에서 숨겨야 할 다른 프로젝트", { exact: true })).toHaveCount(0);
  await expect(E.page.getByText("내 원본 전송 준비.wav", { exact: true })).toHaveCount(0);
  await O.close();
  await E.close();
});
