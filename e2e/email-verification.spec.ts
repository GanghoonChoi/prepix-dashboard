import { test, expect } from "@playwright/test";
import { account, api, json, login, signupCode } from "./helpers";

// Default mode: teams and invitations here are the legacy ones
// (POST /v2/workspaces without a requestKey, /invitations by email list).

test("an unverified newcomer is told an invitation waits, verifies, then sees whose it is and joins", async ({ page, request }) => {
  // A fresh owner: the seeded ones already own a workspace and creation would
  // resume it under another name.
  const host = await account(request, "host");
  const workspace = (await json(request.post(`${api}/v2/workspaces`, { headers: host.headers, data: { name: `Confidential ${Date.now()}` } }))).workspace;
  const newcomer = await account(request, "newcomer", { verified: false });
  const sent = await request.post(`${api}/v2/workspaces/${workspace.id}/invitations`, {
    headers: host.headers,
    data: { emails: [newcomer.email], role: "editor" },
  });
  expect(sent.status()).toBe(201);
  // The name the server stored: what must stay hidden until the code is in.
  const teamName: string = workspace.name;

  await login(page, newcomer, "/dashboard/workspaces");
  await expect(page.getByText("이메일 주소를 인증해 주세요", { exact: true })).toBeVisible();
  await expect(page.getByText(/팀 초대가 1개 있습니다/)).toBeVisible();
  await expect(page.getByText(teamName)).toHaveCount(0);

  // A wrong code is refused, the mailed one works.
  await page.getByRole("link", { name: "코드 입력하기", exact: true }).click();
  await expect(page).toHaveURL(/\/verify-email/);
  const code = await signupCode(request, api, newcomer.email);
  await page.getByLabel("인증 코드").fill(String((Number(code) + 1) % 1_000_000).padStart(6, "0"));
  await page.getByRole("button", { name: "확인", exact: true }).click();
  await expect(page.getByText(/코드가 맞지 않아요/)).toBeVisible();
  await page.getByLabel("인증 코드").fill(code);
  await page.getByRole("button", { name: "확인", exact: true }).click();

  // Back where it came from, the prompt gone, the invitation named.
  await expect(page).toHaveURL(/\/dashboard\/workspaces/);
  await expect(page.getByText(teamName).first()).toBeVisible();
  await expect(page.getByText("이메일 주소를 인증해 주세요", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "초대 수락", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(workspace.id));
});

test("signing in while owing the code: a resent code works, then first run offers the waiting invitation", async ({ page, request }) => {
  const host = await account(request, "host");
  const invitee = await account(request, "invitee", { verified: false });
  const teamName = `Join offer ${Date.now()}`;
  const workspace = (await json(request.post(`${api}/v2/workspaces`, { headers: host.headers, data: { name: teamName } }))).workspace;
  const sent = await request.post(`${api}/v2/workspaces/${workspace.id}/invitations`, {
    headers: host.headers,
    data: { emails: [invitee.email], role: "reviewer" },
  });
  expect(sent.status()).toBe(201);

  // /start sends an account that owes its code to the code page first.
  await login(page, invitee, "/start");
  await expect(page).toHaveURL(/\/verify-email/);
  const first = await signupCode(request, api, invitee.email);
  await page.getByRole("button", { name: "다시 보내기", exact: true }).click();
  await expect(page.getByText("새 코드를 보냈어요.")).toBeVisible();
  // Only the resent code counts; the mail lands after the click returns.
  let code = "";
  await expect
    .poll(async () => {
      code = await signupCode(request, api, invitee.email);
      return code;
    })
    .not.toBe(first);
  await page.getByLabel("인증 코드").fill(code);
  await page.getByRole("button", { name: "확인", exact: true }).click();

  await expect(page).toHaveURL(/\/start/);
  await expect(page.getByRole("heading", { name: "초대가 도착했어요" })).toBeVisible();
  await page.getByRole("button", { name: "나중에 하기", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Prepix를 어떻게 쓰실 건가요?" })).toBeVisible();
  // On in their own space, not the team that invited them.
  await expect(page.getByText(teamName)).toHaveCount(0);
});
