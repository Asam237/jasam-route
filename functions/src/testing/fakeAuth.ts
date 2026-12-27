/** Faux Firebase Auth pour les tests. `fail` simule une interruption sur une opération. */
import type { AuthAdmin, AuthUser } from "../verification.js";

export class FakeAuth implements AuthAdmin {
  users = new Map<string, AuthUser>();
  calls: string[] = [];
  fail?: keyof AuthAdmin;

  add(uid: string, role?: string) {
    this.users.set(uid, { customClaims: role ? { role } : {} });
  }

  role(uid: string) {
    return this.users.get(uid)?.customClaims?.role;
  }

  private step(name: keyof AuthAdmin, uid: string) {
    if (this.fail === name) throw new Error("unavailable");
    if (name !== "getUser") this.calls.push(`${name}:${uid}`);
  }

  private required(uid: string) {
    const user = this.users.get(uid);
    if (!user) throw Object.assign(new Error("no user"), { code: "auth/user-not-found" });
    return user;
  }

  async getUser(uid: string) {
    this.step("getUser", uid);
    return structuredClone(this.required(uid));
  }
  async setCustomUserClaims(uid: string, claims: Record<string, unknown>) {
    this.required(uid);
    this.step("setCustomUserClaims", uid);
    this.users.set(uid, { customClaims: claims });
  }
  async revokeRefreshTokens(uid: string) {
    this.required(uid);
    this.step("revokeRefreshTokens", uid);
  }
  async deleteUser(uid: string) {
    this.required(uid);
    this.step("deleteUser", uid);
    this.users.delete(uid);
  }
}
