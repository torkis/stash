// Dialogs instead of window.confirm / alert / prompt:
//   const dialog = useDialog();
//   if (!(await dialog.confirm({ title, subject, message, danger: true }))) return;
//   await dialog.alert(errorText(err));
//   const password = await dialog.prompt({ title, label, inputType: 'password' });

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';

export interface ConfirmOptions {
  title: string;
  /** What the action is about (e.g. the item's name), shown emphasized. */
  subject?: string;
  message?: string;
  /** Label of the confirm button (default: Delete when `danger`, else OK). */
  confirmLabel?: string;
  /** A destructive action: red confirm button. */
  danger?: boolean;
}

export interface PromptOptions extends ConfirmOptions {
  label: string;
  inputType?: 'text' | 'password';
  minLength?: number;
  /** Prefilled value. */
  initial?: string;
  inputMode?: 'text' | 'numeric';
}

interface Request extends ConfirmOptions {
  /** Only an OK button. */
  alert?: boolean;
  /** Asks for a value. */
  input?: Pick<PromptOptions, 'label' | 'inputType' | 'minLength' | 'initial' | 'inputMode'>;
  /** false: cancelled; string: the entered value (prompt); true: confirmed. */
  resolve: (result: boolean | string) => void;
}

interface DialogApi {
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  alert: (message: string, title?: string) => Promise<void>;
  /** The entered value, or null when cancelled. */
  prompt: (options: PromptOptions) => Promise<string | null>;
}

const DialogContext = createContext<DialogApi | null>(null);

export function useDialog(): DialogApi {
  const api = useContext(DialogContext);
  if (!api) throw new Error('useDialog outside DialogProvider');
  return api;
}

export function DialogProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [request, setRequest] = useState<Request | null>(null);

  const confirm = useCallback(
    (options: ConfirmOptions) =>
      new Promise<boolean>((resolve) => setRequest({ ...options, resolve: (r) => resolve(r !== false) })),
    [],
  );
  const prompt = useCallback(
    ({ label, inputType, minLength, initial, inputMode, ...options }: PromptOptions) =>
      new Promise<string | null>((resolve) =>
        setRequest({
          ...options,
          input: { label, inputType, minLength, initial, inputMode },
          resolve: (r) => resolve(typeof r === 'string' ? r : null),
        }),
      ),
    [],
  );
  const alert = useCallback(
    (message: string, title?: string) =>
      new Promise<void>((resolve) =>
        setRequest({ title: title ?? t('common.error'), message, alert: true, resolve: () => resolve() }),
      ),
    [t],
  );
  const api = useMemo(() => ({ confirm, alert, prompt }), [confirm, alert, prompt]);

  const close = (result: boolean | string) => {
    request?.resolve(result);
    setRequest(null);
  };

  return (
    <DialogContext.Provider value={api}>
      {children}
      {request && <DialogBox request={request} onClose={close} />}
    </DialogContext.Provider>
  );
}

function DialogBox({ request: r, onClose }: { request: Request; onClose: (result: boolean | string) => void }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(r.input?.initial ?? '');

  useEffect(() => {
    ref.current?.showModal();
    // a destructive action needs a deliberate tap: focus Cancel
    (r.input ? inputRef : r.danger ? cancelRef : confirmRef).current?.focus();
  }, [r]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    onClose(r.input ? value : true);
  };

  return (
    <dialog
      ref={ref}
      className="dialog confirm"
      role={r.alert ? 'alertdialog' : 'dialog'}
      aria-labelledby="dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose(false);
      }}
      onClick={(e) => e.target === ref.current && onClose(false)}
    >
      <div className="title" id="dialog-title">
        {r.title}
      </div>
      {r.subject && <div className="subject">{r.subject}</div>}
      {r.message && <p className="message">{r.message}</p>}
      <form className="form" onSubmit={submit}>
        {r.input && (
          <label>
            {r.input.label}
            <input
              ref={inputRef}
              type={r.input.inputType ?? 'text'}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              minLength={r.input.minLength}
              inputMode={r.input.inputMode}
              autoComplete={r.input.inputType === 'password' ? 'new-password' : 'off'}
              required
            />
          </label>
        )}
        <div className="actions">
          {!r.alert && (
            <button type="button" ref={cancelRef} onClick={() => onClose(false)}>
              {t('common.cancel')}
            </button>
          )}
          <button ref={confirmRef} className={r.danger ? 'danger-solid' : 'primary'}>
            {r.confirmLabel ?? (r.danger ? t('common.delete') : t('common.ok'))}
          </button>
        </div>
      </form>
    </dialog>
  );
}
