import fs from 'node:fs/promises';
import type { Server } from 'node:http';
import path from 'node:path';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.ts';
import {
  auditLogs,
  checklists,
  garmentPhotos,
  garments,
  garmentWorkflowStages,
  handoverRecords,
  issueReports,
  orders,
  pickupRecords,
  roles,
  systemSettings,
  userSessions,
  users,
  workflowHistory,
} from '../src/db/schema.ts';
import { createBackendApp } from '../src/server/app.ts';
import { ensureCoreRoles } from '../src/server/services/auth.service.ts';
import { hashPassword, hashToken } from '../src/server/utils/crypto.ts';

const hasSqlEnv = Boolean(
  process.env.DATABASE_URL || (process.env.SQL_HOST && process.env.SQL_DB_NAME)
);

describe.skipIf(!hasSqlEnv)('Controlled Login, SUPERADMIN vs ADMIN RBAC, Session & Regression Tests', () => {
  let server: Server;
  let baseUrl = '';
  const runSuffix = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const testPassword = 'AlmosTest#2026';

  const createdUserIds: string[] = [];
  const createdOrderIds: string[] = [];
  const createdGarmentIds: string[] = [];
  const originalSettingUpdatedBy = new Map<string, string | null>();

  const accounts = {
    superadmin: {
      username: `__test_superadmin_${runSuffix}`,
      email: `superadmin_${runSuffix}@test.local`,
      id: '',
    },
    admin: { username: `__test_admin_${runSuffix}`, email: `admin_${runSuffix}@test.local`, id: '' },
    spotting: {
      username: `__test_spot_${runSuffix}`,
      email: `spot_${runSuffix}@test.local`,
      id: '',
    },
    ironing: {
      username: `__test_iron_${runSuffix}`,
      email: `iron_${runSuffix}@test.local`,
      id: '',
    },
    packing: {
      username: `__test_pack_${runSuffix}`,
      email: `pack_${runSuffix}@test.local`,
      id: '',
    },
    disabled: {
      username: `__test_disabled_${runSuffix}`,
      email: `disabled_${runSuffix}@test.local`,
      id: '',
    },
  };

  beforeAll(async () => {
    const app = createBackendApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });

    await ensureCoreRoles();
    const roleRows = await db.select().from(roles);
    const roleMap = new Map(roleRows.map((r) => [r.code, r.id]));
    const passwordHash = await hashPassword(testPassword);

    const seedDefs = [
      {
        key: 'superadmin' as const,
        roleCode: 'SUPERADMIN',
        isActive: true,
        fullName: 'Test Super Admin',
      },
      { key: 'admin' as const, roleCode: 'ADMIN', isActive: true, fullName: 'Test Admin' },
      { key: 'spotting' as const, roleCode: 'SPOTTING', isActive: true, fullName: 'Test Spotting' },
      { key: 'ironing' as const, roleCode: 'IRONING', isActive: true, fullName: 'Test Ironing' },
      { key: 'packing' as const, roleCode: 'PACKING', isActive: true, fullName: 'Test Packing' },
      { key: 'disabled' as const, roleCode: 'SPOTTING', isActive: false, fullName: 'Test Disabled' },
    ];

    for (const def of seedDefs) {
      const roleId = roleMap.get(def.roleCode);
      if (!roleId) throw new Error(`Missing role ${def.roleCode} in DB`);
      const [inserted] = await db
        .insert(users)
        .values({
          roleId,
          fullName: def.fullName,
          username: accounts[def.key].username,
          email: accounts[def.key].email,
          passwordHash,
          isActive: def.isActive,
        })
        .returning({ id: users.id });
      accounts[def.key].id = inserted.id;
      createdUserIds.push(inserted.id);
    }
  });

  afterAll(async () => {
    if (createdGarmentIds.length) {
      const photos = await db
        .select({ storagePath: garmentPhotos.storagePath, thumbnailPath: garmentPhotos.thumbnailPath })
        .from(garmentPhotos)
        .where(inArray(garmentPhotos.garmentId, createdGarmentIds));

      for (const p of photos) {
        const base = path.resolve(process.cwd(), 'storage', 'photos');
        for (const rel of [p.storagePath, p.thumbnailPath]) {
          const full = path.resolve(base, rel);
          if (full.startsWith(base + path.sep)) {
            await fs.unlink(full).catch(() => {});
          }
        }
      }

      await db.delete(issueReports).where(inArray(issueReports.garmentId, createdGarmentIds));
      await db.delete(handoverRecords).where(inArray(handoverRecords.garmentId, createdGarmentIds));
      await db.delete(checklists).where(inArray(checklists.garmentId, createdGarmentIds));
      await db.delete(garmentPhotos).where(inArray(garmentPhotos.garmentId, createdGarmentIds));
      await db.delete(workflowHistory).where(inArray(workflowHistory.garmentId, createdGarmentIds));
      await db
        .delete(garmentWorkflowStages)
        .where(inArray(garmentWorkflowStages.garmentId, createdGarmentIds));
      await db.delete(garments).where(inArray(garments.id, createdGarmentIds));
    }
    if (createdOrderIds.length) {
      await db.delete(pickupRecords).where(inArray(pickupRecords.orderId, createdOrderIds));
      await db.delete(orders).where(inArray(orders.id, createdOrderIds));
    }
    for (const [key, prevUpdatedBy] of originalSettingUpdatedBy.entries()) {
      await db
        .update(systemSettings)
        .set({ updatedBy: prevUpdatedBy })
        .where(eq(systemSettings.key, key));
    }
    if (createdUserIds.length) {
      await db
        .update(systemSettings)
        .set({ updatedBy: null })
        .where(inArray(systemSettings.updatedBy, createdUserIds));
      await db.delete(auditLogs).where(inArray(auditLogs.actorUserId, createdUserIds));
      await db.delete(userSessions).where(inArray(userSessions.userId, createdUserIds));
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  async function apiCall(path: string, init: RequestInit = {}, token?: string) {
    const headers = new Headers(init.headers || {});
    headers.set('X-Requested-With', 'XMLHttpRequest');
    if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const res = await fetch(`${baseUrl}${path}`, { ...init, headers });
    const json = await res.json();
    return { status: res.status, headers: res.headers, body: json };
  }

  let sharedSuperAdminToken = '';
  let sharedAdminToken = '';
  let sharedSpotToken = '';
  let sharedIronToken = '';

  it('allows valid SUPERADMIN and ADMIN login on /admin portal and rejects employee accounts on /admin portal', async () => {
    const okSuper = await apiCall('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        identifier: accounts.superadmin.username,
        password: testPassword,
        portal: 'ADMIN',
      }),
    });
    expect(okSuper.status).toBe(200);
    expect(okSuper.body.data.user.role).toBe('SUPERADMIN');
    expect(okSuper.headers.get('set-cookie')).toContain('HttpOnly');
    expect(JSON.stringify(okSuper.body)).not.toContain('passwordHash');
    expect(JSON.stringify(okSuper.body)).not.toContain('$scrypt$');
    sharedSuperAdminToken = okSuper.body.data.sessionToken as string;

    const okAdmin = await apiCall('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        identifier: accounts.admin.username,
        password: testPassword,
        portal: 'ADMIN',
      }),
    });
    expect(okAdmin.status).toBe(200);
    expect(okAdmin.body.data.user.role).toBe('ADMIN');
    sharedAdminToken = okAdmin.body.data.sessionToken as string;

    const overviewRes = await apiCall('/api/v1/reports/overview', {}, sharedAdminToken);
    expect(overviewRes.status).toBe(200);

    // SUPERADMIN can access /users, whereas ADMIN is strictly blocked (403 FORBIDDEN)
    const superUsersRes = await apiCall('/api/v1/users', {}, sharedSuperAdminToken);
    expect(superUsersRes.status).toBe(200);
    expect(JSON.stringify(superUsersRes.body)).not.toContain('passwordHash');
    expect(JSON.stringify(superUsersRes.body)).not.toContain('$scrypt$');

    const adminUsersRes = await apiCall('/api/v1/users', {}, sharedAdminToken);
    expect(adminUsersRes.status).toBe(403);
    expect(adminUsersRes.body.error.code).toBe('FORBIDDEN');

    const rejectedEmp = await apiCall('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        identifier: accounts.spotting.username,
        password: testPassword,
        portal: 'ADMIN',
      }),
    });
    expect(rejectedEmp.status).toBe(403);
    expect(rejectedEmp.body.error.code).toBe('ROLE_PORTAL_MISMATCH');
  });

  it('authenticates SPOTTING, IRONING, PACKING with matching division and rejects wrong division, SUPERADMIN, or ADMIN on /login', async () => {
    const spotRes = await apiCall('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        identifier: accounts.spotting.username,
        password: testPassword,
        portal: 'EMPLOYEE',
        selectedDivision: 'SPOTTING',
      }),
    });
    expect(spotRes.status).toBe(200);
    expect(spotRes.body.data.user.role).toBe('SPOTTING');
    sharedSpotToken = spotRes.body.data.sessionToken as string;

    const ironRes = await apiCall('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        identifier: accounts.ironing.email,
        password: testPassword,
        portal: 'EMPLOYEE',
        selectedDivision: 'IRONING',
      }),
    });
    expect(ironRes.status).toBe(200);
    expect(ironRes.body.data.user.role).toBe('IRONING');
    sharedIronToken = ironRes.body.data.sessionToken as string;

    const packRes = await apiCall('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        identifier: accounts.packing.username,
        password: testPassword,
        portal: 'EMPLOYEE',
        selectedDivision: 'PACKING',
      }),
    });
    expect(packRes.status).toBe(200);
    expect(packRes.body.data.user.role).toBe('PACKING');

    // Wrong division selected
    const mismatchRes = await apiCall('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        identifier: accounts.spotting.username,
        password: testPassword,
        portal: 'EMPLOYEE',
        selectedDivision: 'IRONING',
      }),
    });
    expect(mismatchRes.status).toBe(403);
    expect(mismatchRes.body.error.code).toBe('DIVISION_MISMATCH');

    // Super Admin and Admin trying employee portal
    for (const username of [accounts.superadmin.username, accounts.admin.username]) {
      const mgmtOnEmpRes = await apiCall('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          identifier: username,
          password: testPassword,
          portal: 'EMPLOYEE',
          selectedDivision: 'SPOTTING',
        }),
      });
      expect(mgmtOnEmpRes.status).toBe(403);
      expect(mgmtOnEmpRes.body.error.code).toBe('ROLE_PORTAL_MISMATCH');
    }

    // Disabled user blocked
    const disabledRes = await apiCall('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        identifier: accounts.disabled.username,
        password: testPassword,
        portal: 'EMPLOYEE',
        selectedDivision: 'SPOTTING',
      }),
    });
    expect(disabledRes.status).toBe(403);
    expect(disabledRes.body.error.code).toBe('ACCOUNT_DISABLED');

    // Employee blocked from Admin/SuperAdmin endpoints
    const usersCheck = await apiCall('/api/v1/users', {}, sharedSpotToken);
    expect(usersCheck.status).toBe(403);
    const ordersCheck = await apiCall('/api/v1/orders', {}, sharedSpotToken);
    expect(ordersCheck.status).toBe(403);
  });

  it('maintains session across /auth/me, revokes on logout, rejects expired sessions, and restricts password reset to SUPERADMIN', async () => {
    const loginRes = await apiCall('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        identifier: accounts.ironing.username,
        password: testPassword,
        portal: 'EMPLOYEE',
        selectedDivision: 'IRONING',
      }),
    });
    expect(loginRes.status).toBe(200);
    const token = loginRes.body.data.sessionToken as string;

    const meRes = await apiCall('/api/v1/auth/me', {}, token);
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.role).toBe('IRONING');

    const logoutRes = await apiCall('/api/v1/auth/logout', { method: 'POST' }, token);
    expect(logoutRes.status).toBe(200);

    const afterLogoutMe = await apiCall('/api/v1/auth/me', {}, token);
    expect(afterLogoutMe.status).toBe(401);

    const login2 = await apiCall('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        identifier: accounts.ironing.username,
        password: testPassword,
        portal: 'EMPLOYEE',
        selectedDivision: 'IRONING',
      }),
    });
    expect(login2.status).toBe(200);
    const token2 = login2.body.data.sessionToken as string;
    await db
      .update(userSessions)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(userSessions.tokenHash, hashToken(token2)));

    const expiredMe = await apiCall('/api/v1/auth/me', {}, token2);
    expect(expiredMe.status).toBe(401);

    // ADMIN cannot reset another user's password
    const adminResetAttempt = await apiCall(
      `/api/v1/users/${accounts.packing.id}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ password: 'NewPackPass#2026' }),
      },
      sharedAdminToken
    );
    expect(adminResetAttempt.status).toBe(403);

    // SUPERADMIN password reset works and revokes old session
    const empFresh = await apiCall('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        identifier: accounts.packing.username,
        password: testPassword,
        portal: 'EMPLOYEE',
        selectedDivision: 'PACKING',
      }),
    });
    expect(empFresh.status).toBe(200);
    const oldPackToken = empFresh.body.data.sessionToken as string;

    const resetRes = await apiCall(
      `/api/v1/users/${accounts.packing.id}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ password: 'NewPackPass#2026' }),
      },
      sharedSuperAdminToken
    );
    expect(resetRes.status).toBe(200);

    const revokedAfterReset = await apiCall('/api/v1/auth/me', {}, oldPackToken);
    expect(revokedAfterReset.status).toBe(401);

    const loginNewPass = await apiCall('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        identifier: accounts.packing.username,
        password: 'NewPackPass#2026',
        portal: 'EMPLOYEE',
        selectedDivision: 'PACKING',
      }),
    });
    expect(loginNewPass.status).toBe(200);
  });

  it('enforces strict SUPERADMIN vs ADMIN permissions across users, settings, delete, cancel, and claim-superadmin', async () => {
    // 1. claim-superadmin rejects ADMIN when active SUPERADMIN already exists, and rejects SUPERADMIN with 403
    const claimAsAdmin = await apiCall(
      '/api/v1/auth/claim-superadmin',
      {
        method: 'POST',
        body: JSON.stringify({
          fullName: 'Extra Superadmin',
          username: `__extra_sa_${runSuffix}`,
          email: `extra_sa_${runSuffix}@test.local`,
          password: testPassword,
        }),
      },
      sharedAdminToken
    );
    expect(claimAsAdmin.status).toBe(409);
    expect(claimAsAdmin.body.error.code).toBe('SUPERADMIN_ALREADY_EXISTS');

    const claimAsSuperAdmin = await apiCall(
      '/api/v1/auth/claim-superadmin',
      {
        method: 'POST',
        body: JSON.stringify({
          fullName: 'Duplicate Superadmin',
          username: `__dup_sa_${runSuffix}`,
          email: `dup_sa_${runSuffix}@test.local`,
          password: testPassword,
        }),
      },
      sharedSuperAdminToken
    );
    expect(claimAsSuperAdmin.status).toBe(403);

    // 2. Settings strictly restricted to SUPERADMIN
    expect((await apiCall('/api/v1/settings', {}, sharedAdminToken)).status).toBe(403);
    expect(
      (
        await apiCall(
          '/api/v1/settings/sla_hours',
          { method: 'PATCH', body: JSON.stringify({ value: { SPOTTING: 12, IRONING: 12, PACKING: 8 } }) },
          sharedAdminToken
        )
      ).status
    ).toBe(403);

    const settingsGet = await apiCall('/api/v1/settings', {}, sharedSuperAdminToken);
    expect(settingsGet.status).toBe(200);

    const [prevSlaRow] = await db
      .select()
      .from(systemSettings)
      .where(eq(systemSettings.key, 'sla_hours'))
      .limit(1);
    if (prevSlaRow) {
      originalSettingUpdatedBy.set('sla_hours', prevSlaRow.updatedBy ?? null);
    }

    const patchSla = await apiCall(
      '/api/v1/settings/sla_hours',
      {
        method: 'PATCH',
        body: JSON.stringify({
          value: prevSlaRow?.value ?? { SPOTTING: 12, IRONING: 12, PACKING: 8 },
        }),
      },
      sharedSuperAdminToken
    );
    expect(patchSla.status).toBe(200);

    // 3. Users create / self-guardrails / delete unused vs used
    const adminCreateUser = await apiCall(
      '/api/v1/users',
      {
        method: 'POST',
        body: JSON.stringify({
          fullName: 'Unauthorized Create',
          username: `__unauth_${runSuffix}`,
          email: `unauth_${runSuffix}@test.local`,
          role: 'SPOTTING',
          password: testPassword,
        }),
      },
      sharedAdminToken
    );
    expect(adminCreateUser.status).toBe(403);

    const createTempUser = await apiCall(
      '/api/v1/users',
      {
        method: 'POST',
        body: JSON.stringify({
          fullName: 'Temp Unused User',
          username: `__temp_unused_${runSuffix}`,
          email: `temp_unused_${runSuffix}@test.local`,
          role: 'ADMIN',
          password: testPassword,
        }),
      },
      sharedSuperAdminToken
    );
    expect(createTempUser.status).toBe(201);
    const tempUserId = createTempUser.body.data.id as string;
    createdUserIds.push(tempUserId);

    // Cannot delete or demote self
    const deleteSelfRes = await apiCall(
      `/api/v1/users/${accounts.superadmin.id}`,
      { method: 'DELETE' },
      sharedSuperAdminToken
    );
    expect(deleteSelfRes.status).toBe(400);
    expect(deleteSelfRes.body.error.code).toBe('CANNOT_DELETE_SELF');

    const demoteSelfRes = await apiCall(
      `/api/v1/users/${accounts.superadmin.id}`,
      { method: 'PATCH', body: JSON.stringify({ role: 'ADMIN' }) },
      sharedSuperAdminToken
    );
    expect(demoteSelfRes.status).toBe(400);
    expect(demoteSelfRes.body.error.code).toBe('CANNOT_DEMOTE_SELF');

    // ADMIN cannot delete user
    expect(
      (await apiCall(`/api/v1/users/${tempUserId}`, { method: 'DELETE' }, sharedAdminToken)).status
    ).toBe(403);

    // SUPERADMIN can delete unused user
    const deleteUnusedRes = await apiCall(
      `/api/v1/users/${tempUserId}`,
      { method: 'DELETE' },
      sharedSuperAdminToken
    );
    expect(deleteUnusedRes.status).toBe(200);
    expect(deleteUnusedRes.body.data.deleted).toBe(true);

    // 4. Orders & garments: ADMIN can create/edit/hold/resume, CANNOT delete/cancel; SUPERADMIN can delete/cancel
    const emptyOrderRes = await apiCall(
      '/api/v1/orders',
      {
        method: 'POST',
        body: JSON.stringify({
          customerName: `__Empty Order ${runSuffix}`,
          customerPhone: '081211112222',
          orderCategory: 'INDIVIDUAL',
        }),
      },
      sharedAdminToken
    );
    expect(emptyOrderRes.status).toBe(201);
    const emptyOrderId = emptyOrderRes.body.data.id as string;
    createdOrderIds.push(emptyOrderId);

    // ADMIN cannot delete or cancel order
    expect(
      (await apiCall(`/api/v1/orders/${emptyOrderId}`, { method: 'DELETE' }, sharedAdminToken)).status
    ).toBe(403);
    expect(
      (
        await apiCall(
          `/api/v1/orders/${emptyOrderId}/cancel`,
          { method: 'POST', body: JSON.stringify({ reason: 'Admin coba batal' }) },
          sharedAdminToken
        )
      ).status
    ).toBe(403);

    // SUPERADMIN can delete empty order
    const deleteEmptyOrder = await apiCall(
      `/api/v1/orders/${emptyOrderId}`,
      { method: 'DELETE' },
      sharedSuperAdminToken
    );
    expect(deleteEmptyOrder.status).toBe(200);
    expect(deleteEmptyOrder.body.data.deleted).toBe(true);

    // Order with garment for soft-delete & cancel tests
    const cancelOrderRes = await apiCall(
      '/api/v1/orders',
      {
        method: 'POST',
        body: JSON.stringify({
          customerName: `__Cancel Order ${runSuffix}`,
          customerPhone: '081233334444',
          orderCategory: 'VILLA',
        }),
      },
      sharedAdminToken
    );
    expect(cancelOrderRes.status).toBe(201);
    const cancelOrderId = cancelOrderRes.body.data.id as string;
    createdOrderIds.push(cancelOrderId);

    const g1Res = await apiCall(
      '/api/v1/garments',
      {
        method: 'POST',
        body: JSON.stringify({
          orderId: cancelOrderId,
          templateCode: 'FULL_DETAILING',
          garmentName: 'Gaun Test Hapus',
          category: 'Gaun',
          garmentType: 'Evening Gown',
          color: 'Champagne',
          physicalTagNumber: `DEL-${runSuffix.slice(-4)}`,
          initialCondition: 'Ada noda ringan di hem',
        }),
      },
      sharedAdminToken
    );
    expect(g1Res.status).toBe(201);
    const g1Id = g1Res.body.data.id as string;
    createdGarmentIds.push(g1Id);

    // ADMIN can hold & resume garment
    const holdRes = await apiCall(
      `/api/v1/garments/${g1Id}/hold`,
      { method: 'POST', body: JSON.stringify({ version: 1, reason: 'Konfirmasi pelanggan' }) },
      sharedAdminToken
    );
    expect(holdRes.status).toBe(200);
    const resumeRes = await apiCall(
      `/api/v1/garments/${g1Id}/resume`,
      { method: 'POST', body: JSON.stringify({ version: 2, notes: 'Lanjut proses' }) },
      sharedAdminToken
    );
    expect(resumeRes.status).toBe(200);

    // Upload photo then verify ADMIN cannot delete photo while SUPERADMIN can
    const pngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const photoForm = new FormData();
    photoForm.append('photoType', 'FRONT');
    photoForm.append('file', new Blob([Buffer.from(pngBase64, 'base64')], { type: 'image/png' }), 'test.png');
    const upPhotoRes = await fetch(`${baseUrl}/api/v1/garments/${g1Id}/photos`, {
      method: 'POST',
      headers: {
        'X-Requested-With': 'XMLHttpRequest',
        Authorization: `Bearer ${sharedAdminToken}`,
      },
      body: photoForm,
    });
    expect(upPhotoRes.status).toBe(201);
    const upPhotoJson = await upPhotoRes.json();
    const photoId = upPhotoJson.data.id as string;

    expect(
      (await apiCall(`/api/v1/photos/${photoId}`, { method: 'DELETE' }, sharedAdminToken)).status
    ).toBe(403);
    expect(
      (await apiCall(`/api/v1/photos/${photoId}`, { method: 'DELETE' }, sharedSuperAdminToken)).status
    ).toBe(200);

    // ADMIN cannot delete garment; SUPERADMIN can soft-delete garment
    expect(
      (await apiCall(`/api/v1/garments/${g1Id}`, { method: 'DELETE' }, sharedAdminToken)).status
    ).toBe(403);
    const delGarmentRes = await apiCall(
      `/api/v1/garments/${g1Id}`,
      { method: 'DELETE', body: JSON.stringify({ reason: 'Salah input test' }) },
      sharedSuperAdminToken
    );
    expect(delGarmentRes.status).toBe(200);
    expect(delGarmentRes.body.data.deleted).toBe(true);

    // SUPERADMIN can cancel order
    const cancelRes = await apiCall(
      `/api/v1/orders/${cancelOrderId}/cancel`,
      { method: 'POST', body: JSON.stringify({ reason: 'Dibatalkan pelanggan test' }) },
      sharedSuperAdminToken
    );
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.status).toBe('CANCELLED');
  }, 20_000);

  it('preserves operational regression: order, garment, photo upload, spotting->ironing workflow, and cross-division protection', async () => {
    const adminToken = sharedAdminToken;
    const spotToken = sharedSpotToken;
    const ironToken = sharedIronToken;

    // 1. Create order (ADMIN)
    const orderRes = await apiCall(
      '/api/v1/orders',
      {
        method: 'POST',
        body: JSON.stringify({
          customerName: `__Test Pelanggan ${runSuffix}`,
          customerPhone: '081200009999',
          orderCategory: 'INDIVIDUAL',
        }),
      },
      adminToken
    );
    expect(orderRes.status).toBe(201);
    const orderId = orderRes.body.data.id as string;
    createdOrderIds.push(orderId);

    // 2. Register garment (FULL_DETAILING -> WAITING_SPOTTING)
    const garmentRes = await apiCall(
      '/api/v1/garments',
      {
        method: 'POST',
        body: JSON.stringify({
          orderId,
          templateCode: 'FULL_DETAILING',
          garmentName: 'Jas Test Regresi',
          category: 'Formal',
          garmentType: 'Jas',
          color: 'Navy',
          physicalTagNumber: `T-${runSuffix.slice(-4)}`,
          initialCondition: 'Baik, perlu pembersihan kerah',
        }),
      },
      adminToken
    );
    expect(garmentRes.status).toBe(201);
    const garmentId = garmentRes.body.data.id as string;
    let version = garmentRes.body.data.version as number;
    createdGarmentIds.push(garmentId);
    expect(garmentRes.body.data.currentStatus).toBe('WAITING_SPOTTING');

    // 3. Upload 1x1 valid PNG photo
    const pngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const form = new FormData();
    form.append('photoType', 'FRONT');
    form.append('file', new Blob([Buffer.from(pngBase64, 'base64')], { type: 'image/png' }), 'test.png');
    const photoRes = await fetch(`${baseUrl}/api/v1/garments/${garmentId}/photos`, {
      method: 'POST',
      headers: {
        'X-Requested-With': 'XMLHttpRequest',
        Authorization: `Bearer ${adminToken}`,
      },
      body: form,
    });
    expect(photoRes.status).toBe(201);

    // 4. Ironing staff CANNOT start a garment waiting in Spotting
    const wrongDeptStart = await apiCall(
      `/api/v1/garments/${garmentId}/start`,
      {
        method: 'POST',
        body: JSON.stringify({ version, verificationMethod: 'PHYSICAL_TAG' }),
      },
      ironToken
    );
    expect(wrongDeptStart.status).toBe(403);

    // 5. Spotting staff sees garment in queue and completes workflow -> WAITING_IRONING
    const spotQueue = await apiCall('/api/v1/staff/queue?status=WAITING', {}, spotToken);
    expect(spotQueue.status).toBe(200);
    expect(spotQueue.body.data.some((g: { id: string }) => g.id === garmentId)).toBe(true);

    const startRes = await apiCall(
      `/api/v1/garments/${garmentId}/start`,
      {
        method: 'POST',
        body: JSON.stringify({ version, verificationMethod: 'PHYSICAL_TAG' }),
      },
      spotToken
    );
    expect(startRes.status).toBe(200);
    version = startRes.body.data.version as number;

    const checklistGet = await apiCall(`/api/v1/garments/${garmentId}/checklist`, {}, spotToken);
    expect(checklistGet.status).toBe(200);
    const items = checklistGet.body.data[0].items.map((i: { itemKey: string }) => ({
      itemKey: i.itemKey,
      isChecked: true,
    }));

    const checklistSave = await apiCall(
      `/api/v1/garments/${garmentId}/checklist`,
      {
        method: 'POST',
        body: JSON.stringify({
          identityVerified: true,
          verificationMethod: 'PHYSICAL_TAG',
          items,
        }),
      },
      spotToken
    );
    expect(checklistSave.status).toBe(200);

    const handoverRes = await apiCall(
      `/api/v1/garments/${garmentId}/handover`,
      {
        method: 'POST',
        body: JSON.stringify({
          version,
          physicalTagVerified: true,
          conditionNotes: 'Spotting selesai',
        }),
      },
      spotToken
    );
    expect(handoverRes.status).toBe(200);
    expect(handoverRes.body.data.currentDepartment).toBe('IRONING');
    expect(handoverRes.body.data.currentStatus).toBe('WAITING_IRONING');
  }, 20_000);

  it('supports multi-item album registration, shared physical tags within the same order, and column-grouped photo albums', async () => {
    const adminToken = sharedAdminToken;

    // 1. Create Villa order (e.g., Villa De Alas)
    const villaOrderRes = await apiCall(
      '/api/v1/orders',
      {
        method: 'POST',
        body: JSON.stringify({
          customerName: `__Villa De Alas ${runSuffix}`,
          customerPhone: '081277778888',
          orderCategory: 'VILLA',
        }),
      },
      adminToken
    );
    expect(villaOrderRes.status).toBe(201);
    const villaOrderId = villaOrderRes.body.data.id as string;
    createdOrderIds.push(villaOrderId);

    const sharedTag = `VILLA-LAS-${runSuffix.slice(-4).toUpperCase()}`;

    // 2. Register 1 multi-column album totaling 20 pcs (Baju: 3, Kemeja: 5, Handuk: 12)
    const albumRes = await apiCall(
      '/api/v1/garments',
      {
        method: 'POST',
        body: JSON.stringify({
          orderId: villaOrderId,
          templateCode: 'FULL_DETAILING',
          garmentName: 'Album Linen & Pakaian Villa De Alas',
          category: 'Campuran / Album',
          garmentType: 'Baju (3), Kemeja (5), Handuk (12)',
          albumItems: [
            { slotKey: 'col-1', label: 'Baju', quantity: 3, color: 'Putih' },
            { slotKey: 'col-2', label: 'Kemeja', quantity: 5, color: 'Biru' },
            { slotKey: 'col-3', label: 'Handuk', quantity: 12, color: 'Putih' },
          ],
          color: 'Putih / Variasi',
          physicalTagNumber: sharedTag,
          initialCondition: 'Batch kotor masuk per album',
        }),
      },
      adminToken
    );
    expect(albumRes.status).toBe(201);
    const albumId = albumRes.body.data.id as string;
    createdGarmentIds.push(albumId);
    expect(albumRes.body.data.quantity).toBe(20);
    expect(albumRes.body.data.albumItems).toHaveLength(3);
    expect(albumRes.body.data.physicalTagNumber).toBe(sharedTag);

    // 3. Register a second album inside the SAME order using the SAME shared physical tag -> succeeds (201)
    const sameOrderSecondAlbumRes = await apiCall(
      '/api/v1/garments',
      {
        method: 'POST',
        body: JSON.stringify({
          orderId: villaOrderId,
          templateCode: 'FULL_DETAILING',
          garmentName: 'Album Tambahan Villa De Alas',
          category: 'Linen',
          garmentType: 'Sprei (4)',
          albumItems: [{ slotKey: 'col-1', label: 'Sprei', quantity: 4 }],
          color: 'Putih',
          physicalTagNumber: sharedTag,
          initialCondition: 'Batch tambahan tag sama',
        }),
      },
      adminToken
    );
    expect(sameOrderSecondAlbumRes.status).toBe(201);
    const album2Id = sameOrderSecondAlbumRes.body.data.id as string;
    createdGarmentIds.push(album2Id);
    expect(sameOrderSecondAlbumRes.body.data.quantity).toBe(4);

    // 4. Another DIFFERENT active order attempting the same physical tag is rejected with 409 DUPLICATE_ACTIVE_TAG
    const otherOrderRes = await apiCall(
      '/api/v1/orders',
      {
        method: 'POST',
        body: JSON.stringify({
          customerName: `__Villa Lain ${runSuffix}`,
          customerPhone: '081299990000',
          orderCategory: 'VILLA',
        }),
      },
      adminToken
    );
    expect(otherOrderRes.status).toBe(201);
    const otherOrderId = otherOrderRes.body.data.id as string;
    createdOrderIds.push(otherOrderId);

    const crossOrderConflictRes = await apiCall(
      '/api/v1/garments',
      {
        method: 'POST',
        body: JSON.stringify({
          orderId: otherOrderId,
          templateCode: 'FULL_DETAILING',
          garmentName: 'Konflik Tag',
          category: 'Baju',
          garmentType: 'Baju',
          color: 'Hitam',
          physicalTagNumber: sharedTag,
          initialCondition: 'Seharusnya ditolak',
        }),
      },
      adminToken
    );
    expect(crossOrderConflictRes.status).toBe(409);
    expect(crossOrderConflictRes.body.error.code).toBe('DUPLICATE_ACTIVE_TAG');

    // 5. Upload column-grouped photos and query /api/v1/photos/albums?search=...
    const pngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

    const uploadCol1Form = new FormData();
    uploadCol1Form.append('photoType', 'FRONT');
    uploadCol1Form.append('albumSlotKey', 'col-1');
    uploadCol1Form.append('albumSlotLabel', 'Kolom 1 · Baju (3 pcs)');
    uploadCol1Form.append(
      'file',
      new Blob([Buffer.from(pngBase64, 'base64')], { type: 'image/png' }),
      'baju-kolom1.png'
    );
    const col1PhotoRes = await fetch(`${baseUrl}/api/v1/garments/${albumId}/photos`, {
      method: 'POST',
      headers: {
        'X-Requested-With': 'XMLHttpRequest',
        Authorization: `Bearer ${adminToken}`,
      },
      body: uploadCol1Form,
    });
    expect(col1PhotoRes.status).toBe(201);
    const col1PhotoJson = await col1PhotoRes.json();
    expect(col1PhotoJson.data.albumSlotKey).toBe('col-1');
    expect(col1PhotoJson.data.albumSlotLabel).toBe('Kolom 1 · Baju (3 pcs)');

    const uploadCol2Form = new FormData();
    uploadCol2Form.append('photoType', 'DETAIL');
    uploadCol2Form.append('albumSlotKey', 'col-2');
    uploadCol2Form.append('albumSlotLabel', 'Kolom 2 · Kemeja (5 pcs)');
    uploadCol2Form.append(
      'file',
      new Blob([Buffer.from(pngBase64, 'base64')], { type: 'image/png' }),
      'kemeja-kolom2.png'
    );
    const col2PhotoRes = await fetch(`${baseUrl}/api/v1/garments/${albumId}/photos`, {
      method: 'POST',
      headers: {
        'X-Requested-With': 'XMLHttpRequest',
        Authorization: `Bearer ${adminToken}`,
      },
      body: uploadCol2Form,
    });
    expect(col2PhotoRes.status).toBe(201);

    const albumsSearchRes = await apiCall(
      `/api/v1/photos/albums?search=${encodeURIComponent(sharedTag)}`,
      {},
      adminToken
    );
    expect(albumsSearchRes.status).toBe(200);
    expect(albumsSearchRes.body.data).toHaveLength(1);
    const returnedAlbum = albumsSearchRes.body.data[0];
    expect(returnedAlbum.id).toBe(albumId);
    expect(returnedAlbum.quantity).toBe(20);
    expect(returnedAlbum.photos).toHaveLength(2);
    expect(returnedAlbum.photos.map((p: { albumSlotKey: string }) => p.albumSlotKey)).toEqual([
      'col-1',
      'col-2',
    ]);
  }, 20_000);
});
