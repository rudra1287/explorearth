import {
  LoaderCircle, LogOut, MessageCircle, Phone, Settings, Trash2, UserRound, UsersRound, X
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { AuthUser } from './authApi';

type Props = {
  user: AuthUser;
  active: 'chats' | 'friends' | 'calls' | 'profile' | 'settings';
  authBusy: boolean;
  onNavigate: (path: string) => void;
  onSignOut: () => void;
  className?: string;
  children?: ReactNode;
};

const links = [
  { id: 'chats', label: 'Chats', path: '/', Icon: MessageCircle },
  { id: 'friends', label: 'Friends', path: '/friends', Icon: UsersRound },
  { id: 'calls', label: 'Calls', path: '/calls', Icon: Phone },
  { id: 'profile', label: 'My Profile', path: '/profile', Icon: UserRound },
  { id: 'settings', label: 'Settings', path: '/settings', Icon: Settings }
] as const;

export default function PrivateNavigation({
  user,
  active,
  authBusy,
  onNavigate,
  onSignOut,
  className,
  children
}: Props) {
  return (
    <aside className={`people-sidebar${className ? ` ${className}` : ''}`}>
      <button className="people-brand" type="button" onClick={() => onNavigate('/')}>
        <span className="people-brand-mark"><MessageCircle size={18} /></span>
        <span>NOVA CONNECT<small>PRIVATE COMMUNICATION</small></span>
      </button>
      <div className="people-sidebar-account">
        <span className="people-avatar">
          <UserRound size={20} />
          {user.avatarUrl && <img src={user.avatarUrl} alt="" onError={(event) => event.currentTarget.remove()} />}
        </span>
        <span><strong>{user.displayName}</strong><small>@{user.username}</small></span>
      </div>
      <nav className="people-navigation" aria-label="Private application">
        {links.map(({ id, label, path, Icon }) => (
          <button
            type="button"
            className={active === id ? 'active' : ''}
            key={id}
            aria-current={active === id ? 'page' : undefined}
            onClick={() => onNavigate(path)}
          >
            <Icon size={17} /> {label}
          </button>
        ))}
      </nav>
      {children}
      <button
        className="people-signout"
        type="button"
        onClick={onSignOut}
        disabled={authBusy}
      >
        <LogOut size={16} /> Sign out
      </button>
      <p className="people-sidebar-footnote">Private conversations. Your space.</p>
    </aside>
  );
}

export function PeopleConfirmDialog({
  title,
  description,
  confirmLabel,
  busy = false,
  onCancel,
  onConfirm
}: {
  title: string;
  description: string;
  confirmLabel: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="people-confirm-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !busy) onCancel();
    }}>
      <section
        className="people-confirm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="people-confirm-title"
        aria-describedby="people-confirm-description"
      >
        <span className="people-confirm-icon"><Trash2 size={19} /></span>
        <h2 id="people-confirm-title">{title}</h2>
        <p id="people-confirm-description">{description}</p>
        <footer>
          <button type="button" onClick={onCancel} disabled={busy}><X size={14} /> Cancel</button>
          <button className="people-confirm-action" type="button" onClick={onConfirm} disabled={busy}>
            {busy ? <LoaderCircle className="loading-icon" size={14} /> : <Trash2 size={14} />}
            {confirmLabel}
          </button>
        </footer>
      </section>
    </div>
  );
}
