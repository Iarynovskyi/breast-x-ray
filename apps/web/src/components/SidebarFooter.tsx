import {
  Popover,
  SegmentedControl,
  Switch,
  useComputedColorScheme,
  useMantineColorScheme,
} from '@mantine/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { useHealth } from '../api/client';
import type { LiveState } from '../api/events';
import type { Health } from '../api/types';
import { useAuth } from '../auth/AuthProvider';
import { setAlertsEnabled, useAlertsEnabled } from '../lib/alerts';
import { LanguageSwitch } from './LanguageSwitch';

export type SystemLevel = 'ok' | 'warn' | 'down' | 'unknown';

export function systemLevel(h: Health | undefined, live: LiveState): SystemLevel {
  if (!h) return 'unknown';
  if (!h.inference?.ok || !h.orthanc?.ok || !h.db?.ok || !h.redis?.ok) return 'down';
  if (live !== 'live') return 'warn';
  return 'ok';
}

const LEVEL_COLOR: Record<SystemLevel, string> = {
  ok: 'var(--ms-ok)',
  warn: 'var(--ms-mid-fg)',
  down: 'var(--ms-high-fg)',
  unknown: 'var(--ms-faint)',
};

function Dot({ color, size = 8 }: { color: string; size?: number }) {
  return (
    <span
      aria-hidden
      style={{ width: size, height: size, borderRadius: size / 2, background: color, flex: `0 0 ${size}px` }}
    />
  );
}

function SystemStatusRow({ live }: { live: LiveState }) {
  const { t } = useTranslation();
  const { data: h } = useHealth();
  const [opened, setOpened] = useState(false);
  const level = systemLevel(h, live);
  const summary =
    level === 'ok'
      ? t('status.allOk')
      : level === 'warn'
        ? t('status.someWarn')
        : level === 'down'
          ? !h?.inference?.ok
            ? t('status.modelDown')
            : t('status.someDown')
          : t('status.checking');
  const orthanc = h?.orthanc;
  const lines: [boolean | undefined, string][] = [
    [
      orthanc?.ok,
      orthanc?.ok
        ? t('status.dicom', { aet: orthanc.aet ?? 'MEDISCAN', port: orthanc.dicomPort ?? 4242 })
        : t('status.orthancDown'),
    ],
    [h?.inference?.ok, h?.inference?.ok ? t('status.modelReady') : t('status.modelDown')],
    [
      live === 'live' ? true : live === 'reconnecting' ? false : undefined,
      live === 'live' ? t('status.live') : t('status.connecting'),
    ],
  ];
  if (h && (!h.db?.ok || !h.redis?.ok)) lines.push([false, t('status.storageDown')]);
  return (
    <Popover opened={opened} onChange={setOpened} position="right-end" withArrow shadow="md" offset={10}>
      <Popover.Target>
        <button
          type="button"
          className="ms-foot-row"
          data-testid="system-status"
          data-level={level}
          aria-label={`${t('status.region')}: ${summary}`}
          aria-expanded={opened}
          onClick={() => setOpened((o) => !o)}
          onMouseEnter={() => setOpened(true)}
          onMouseLeave={() => setOpened(false)}
          onFocus={() => setOpened(true)}
          onBlur={() => setOpened(false)}
        >
          <Dot color={LEVEL_COLOR[level]} size={10} />
          <span className="ms-foot-text">{summary}</span>
        </button>
      </Popover.Target>
      <Popover.Dropdown>
        <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 6 }}>{t('status.region')}</div>
        <ul aria-label={t('status.region')} className="ms-status-list" data-testid="system-status-details">
          {lines.map(([ok, text]) => (
            <li key={text}>
              <Dot color={ok === undefined ? LEVEL_COLOR.unknown : ok ? LEVEL_COLOR.ok : LEVEL_COLOR.down} />
              <span>{text}</span>
            </li>
          ))}
        </ul>
      </Popover.Dropdown>
    </Popover>
  );
}

export function initials(login: string): string {
  const parts = login.split(/[._-]+/).filter(Boolean);
  const s = parts.length > 1 ? parts[0][0] + parts[1][0] : login.slice(0, 2);
  return s.toUpperCase();
}

function Avatar({ login }: { login: string }) {
  return (
    <span aria-hidden className="ms-avatar">
      {initials(login)}
    </span>
  );
}

function ThemeSwitch() {
  const { t } = useTranslation();
  const { setColorScheme } = useMantineColorScheme();
  const scheme = useComputedColorScheme('dark');
  return (
    <SegmentedControl
      size="xs"
      value={scheme}
      onChange={(v) => setColorScheme(v as 'dark' | 'light')}
      aria-label={t('theme.label')}
      data-testid="theme-switch"
      data={[
        { value: 'dark', label: t('theme.darkShort') },
        { value: 'light', label: t('theme.lightShort') },
      ]}
    />
  );
}

function UserMenu() {
  const { t } = useTranslation();
  const { me, logout } = useAuth();
  const navigate = useNavigate();
  const [opened, setOpened] = useState(false);
  const alertsOn = useAlertsEnabled();
  if (!me) return null;
  const roles = me.user.roles.map((r) => t(`roles.${r}`)).join(', ');
  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      position="right-end"
      withArrow
      shadow="md"
      offset={10}
      width={280}
      trapFocus
      returnFocus
    >
      <Popover.Target>
        <button
          type="button"
          className="ms-foot-row ms-user-btn"
          data-testid="user-menu-button"
          aria-haspopup="dialog"
          aria-expanded={opened}
          aria-label={t('userMenu.open', { login: me.user.login })}
          onClick={() => setOpened((o) => !o)}
        >
          <Avatar login={me.user.login} />
          <span className="ms-foot-text" data-testid="current-user" style={{ fontWeight: 600 }}>
            {me.user.login}
          </span>
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden
          >
            <path d="M8 10l4-4 4 4M8 14l4 4 4-4" />
          </svg>
        </button>
      </Popover.Target>
      <Popover.Dropdown aria-label={t('userMenu.region')} data-testid="user-menu">
        <div className="ms-menu">
          <div className="ms-menu-head">
            <Avatar login={me.user.login} />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {me.user.login}
              </div>
              <div style={{ fontSize: 12, color: 'var(--ms-muted)' }} data-testid="user-roles">
                {roles}
              </div>
            </div>
          </div>
          <div className="ms-menu-sep" />
          <div className="ms-menu-field">
            <span>{t('lang.label')}</span>
            <LanguageSwitch />
          </div>
          <div className="ms-menu-field">
            <span>{t('theme.label')}</span>
            <ThemeSwitch />
          </div>
          {me.user.roles.includes('doctor') && (
            <div className="ms-menu-field" style={{ alignItems: 'flex-start' }}>
              <Switch
                size="sm"
                checked={alertsOn}
                onChange={(e) => setAlertsEnabled(e.currentTarget.checked)}
                aria-label={t('alerts.toggle')}
                aria-description={t('alerts.hint')}
                label={t('alerts.toggle')}
                description={t('alerts.hint')}
                styles={{ label: { fontSize: 13 }, description: { fontSize: 11, lineHeight: 1.35 } }}
              />
            </div>
          )}
          <div className="ms-menu-sep" />
          <button
            type="button"
            className="ms-menu-item"
            onClick={() => {
              setOpened(false);
              navigate('/change-password');
            }}
          >
            {t('menu.changePassword')}
          </button>
          <button
            type="button"
            className="ms-menu-item ms-menu-danger"
            onClick={() => {
              setOpened(false);
              void logout();
            }}
          >
            {t('actions.signOut')}
          </button>
        </div>
      </Popover.Dropdown>
    </Popover>
  );
}

export function SidebarFooter({ live }: { live: LiveState }) {
  return (
    <div className="ms-nav-foot">
      <div className="ms-nav-status">
        <SystemStatusRow live={live} />
      </div>
      <UserMenu />
    </div>
  );
}

export function ModelDownBanner() {
  const { t } = useTranslation();
  const { data: h } = useHealth();
  if (!h || h.inference?.ok !== false) return null;
  return (
    <div role="alert" className="ms-banner" data-testid="model-down-banner">
      <Dot color="var(--ms-high-fg)" size={10} />
      <span>{t('status.modelDownBanner')}</span>
    </div>
  );
}
