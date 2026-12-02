import { test, expect, type APIRequestContext } from "@playwright/test";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { account, api, invite, json, login, paidTeam, type Account } from "./helpers";

// The app signs every device step; the proofs here use the backend's own
// encoders from its build (dist), next to the fixture scripts.
const backend = createRequire(resolve(process.env.B2B_E2E_FIXTURE_DIR ?? "../prepix-backend/backend/scripts", "../package.json"));
const { inputHash } = backend("./dist/b2b/policy");
const { registrationProof, grantProof, acknowledgementProof } = backend("./dist/b2b/device-crypto");

/** A computer `user` registers and opens `projectId` on, as the app does. `ack` is
 * the computer confirming its retirement the next time it is online. */
async function device(request: APIRequestContext, teamId: string, user: Account, projectId: string) {
  const pair = generateKeyPairSync("ed25519"),
    deviceId = randomUUID(),
    base = `${api}/v2/workspaces/${teamId}/b2b/licences/devices`;
  const proof = (value: unknown) => sign(null, Buffer.from(inputHash(value)), pair.privateKey).toString("base64url");
  const registration = { requestKey: randomUUID(), deviceId, publicKey: pair.publicKey.export({ type: "spki", format: "der" }).toString("base64url") };
  expect((await request.post(base, { headers: user.headers, data: { ...registration, signature: proof(registrationProof(teamId, user.id, registration)) } })).status()).toBe(201);
  const challenge = await json(request.post(`${base}/challenges`, { headers: user.headers, data: { requestKey: randomUUID(), deviceId, projectId } }));
  const input = { requestKey: randomUUID(), deviceId, projectId, challengeId: challenge.challengeId };
  const issued = await request.post(`${base}/grants`, { headers: user.headers, data: { ...input, signature: proof(grantProof(teamId, user.id, input)) } });
  expect(issued.status()).toBe(201);
  const grant = (await issued.json()).data.grant;
  return {
    deviceId,
    ack: async () => {
      const done = { requestKey: randomUUID(), deviceId, grantIds: [grant.id] };
      expect((await request.post(`${base}/acknowledge`, { data: { ...done, signature: proof(acknowledgementProof(teamId, done)) } })).status()).toBe(201);
    },
  };
}

test("owner sees only their own computers on the team home and retires one; it leaves once the computer confirms", async ({ page, request }) => {
  test.setTimeout(90_000);
  const [owner, staff] = await Promise.all([account(request, "device-owner"), account(request, "device-staff")]);
  const id = await paidTeam(request, owner);
  const project = (await json(request.post(`${api}/v2/workspaces/${id}/b2b/projects`, { headers: owner.headers, data: { name: "Device project", requestKey: randomUUID() } }))).project.id as string;
  await invite(request, owner, id, project, staff, "external", "producer");
  const first = await device(request, id, owner, project);
  await device(request, id, owner, project);
  await device(request, id, owner, project);
  const theirs = await device(request, id, staff, project);

  await login(page, owner, `/dashboard/workspaces/${id}`);
  const devices = page.getByRole("region", { name: "내 등록 장치", exact: true });
  await expect(devices.getByText("3 / 3", { exact: true })).toBeVisible();
  await expect(devices.getByText(theirs.deviceId.slice(0, 8), { exact: false })).toHaveCount(0);
  const row = devices.getByRole("listitem").filter({ hasText: `장치 ${first.deviceId.slice(0, 8)}` });
  await row.getByRole("button", { name: "등록 해제", exact: true }).click();
  await expect(row.getByText(/해제 중/)).toBeVisible();
  await first.ack();
  await page.reload();
  await expect(row).toHaveCount(0);
  await expect(devices.getByText("2 / 3", { exact: true })).toBeVisible();
});
