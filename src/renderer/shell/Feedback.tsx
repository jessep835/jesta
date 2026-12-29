import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useApp } from '../stores/app';
import { Icon } from '../components/Icon';
import { Button, Dialog, IconButton, TextField } from '../components/ui';
import { ToolbarNotice } from './Toolbar';

const ICON = { success: 'circle-check', error: 'circle-alert', info: 'info' } as const;

export function Toasts() {
  const toasts = useApp((s) => s.toasts);
  const webVisible = useApp((s) => s.webVisible);
  const dismiss = useApp((s) => s.dismissToast);
  if (!toasts.length) return null;
  if (webVisible) {
    const t = toasts[toasts.length - 1];
    return (
      <ToolbarNotice>
        <span className="toolbar-notice" key={t.id} role="status" title={t.body}>
          <Icon name={ICON[t.kind]} size={14} className={`notice-icon is-${t.kind}`} />
          <span className="ellipsis">{t.title}</span>
        </span>
      </ToolbarNotice>
    );
  }
  return createPortal(
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="toast">
          <Icon name={ICON[t.kind]} size={16} className={`toast-icon is-${t.kind}`} />
          <div className="toast-text">
            <div className="toast-title">{t.title}</div>
            {t.body && <div className="toast-body">{t.body}</div>}
          </div>
          <IconButton icon="x" label="Dismiss" size="xs" onClick={() => dismiss(t.id)} />
        </div>
      ))}
    </div>,
    document.body,
  );
}

export function ConfirmHost() {
  const req = useApp((s) => s.confirmReq);
  const close = (ok: boolean) => {
    req?.resolve(ok);
    useApp.setState({ confirmReq: null });
  };
  return (
    <Dialog
      open={!!req}
      onClose={() => close(false)}
      title={req?.title ?? ''}
      width={420}
      footer={
        <>
          <Button variant="ghost" onClick={() => close(false)}>
            Cancel
          </Button>
          <Button variant={req?.danger ? 'danger' : 'primary'} onClick={() => close(true)} autoFocus>
            {req?.confirmLabel ?? 'Confirm'}
          </Button>
        </>
      }
    >
      {req?.body && <p>{req.body}</p>}
    </Dialog>
  );
}

export function PromptHost() {
  const req = useApp((s) => s.promptReq);
  const [value, setValue] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (req) {
      setValue(req.initial ?? '');
      requestAnimationFrame(() => {
        input.current?.focus();
        input.current?.select();
      });
    }
  }, [req]);
  const close = (v: string | null) => {
    req?.resolve(v);
    useApp.setState({ promptReq: null });
  };
  return (
    <Dialog
      open={!!req}
      onClose={() => close(null)}
      title={req?.title ?? ''}
      width={400}
      footer={
        <>
          <Button variant="ghost" onClick={() => close(null)}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => close(value)}>
            {req?.confirmLabel ?? 'OK'}
          </Button>
        </>
      }
    >
      <TextField
        ref={input}
        value={value}
        placeholder={req?.label}
        fieldSize="lg"
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') close(value);
        }}
      />
    </Dialog>
  );
}
