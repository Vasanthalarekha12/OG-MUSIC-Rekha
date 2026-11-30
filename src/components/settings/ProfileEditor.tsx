import { useEffect, useRef, useState } from 'react';
import { Camera, Loader2, Trash2, Check } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { showToast } from '../ui/Toast';
import { makeProfilePhoto } from '../../utils/imageResize';

/** Change your name and profile photo. Friends and listening rooms show the new ones. */
export const ProfileEditor = () => {
  const { user, updateProfile } = useAuth();
  const fileRef = useRef<HTMLInputElement>(null);

  const [name, setName] = useState(user?.displayName || '');
  // undefined = keep current photo, null = remove it, object = new photo
  const [photo, setPhoto] = useState<{ full: string; thumb: string } | null | undefined>(undefined);
  const [preparing, setPreparing] = useState(false);
  const [saving, setSaving] = useState(false);

  // Follow the account if it changes elsewhere (e.g. after saving)
  useEffect(() => { setName(user?.displayName || ''); }, [user?.displayName]);

  if (!user) return null;

  const shownPhoto = photo === undefined ? user.photoURL : photo?.full;
  const trimmed = name.trim();
  const nameChanged = trimmed !== (user.displayName || '').trim();
  const changed = (nameChanged && trimmed.length > 0) || photo !== undefined;
  const initial = (trimmed || user.email || '?').charAt(0).toUpperCase();

  const pickPhoto = async (file: File | undefined) => {
    if (!file) return;
    setPreparing(true);
    try {
      setPhoto(await makeProfilePhoto(file));
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'This photo could not be used.', 'error');
    } finally {
      setPreparing(false);
      if (fileRef.current) fileRef.current.value = ''; // allow picking the same file again
    }
  };

  const save = async () => {
    if (!trimmed) { showToast('Please enter your name.', 'error'); return; }
    setSaving(true);
    try {
      await updateProfile({
        ...(nameChanged ? { displayName: trimmed } : {}),
        ...(photo !== undefined ? { photo } : {}),
      });
      setPhoto(undefined);
      showToast('Profile updated', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save. Please try again.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const busy = preparing || saving;

  return (
    <div style={{
      backgroundColor: 'var(--surface)',
      borderRadius: 'var(--radius-lg)',
      border: '1px solid var(--border)',
      padding: 'clamp(16px, 4vw, 24px)',
      display: 'flex',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: '20px',
    }}>
      {/* Photo */}
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px', flexShrink: 0, margin: '0 auto' }}>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={busy}
          aria-label="Change profile photo"
          style={{
            position: 'relative', width: '104px', height: '104px', borderRadius: '50%', padding: 0,
            border: '2px solid var(--border)', overflow: 'hidden', cursor: busy ? 'wait' : 'pointer',
            backgroundColor: 'var(--surface-elevated)',
          }}
        >
          {shownPhoto ? (
            <img src={shownPhoto} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
          ) : (
            <span style={{ fontSize: '40px', fontWeight: 800, color: 'var(--text-primary)' }}>{initial}</span>
          )}
          <span style={{
            position: 'absolute', right: '4px', bottom: '4px', width: '32px', height: '32px', borderRadius: '50%',
            backgroundColor: 'var(--brand-red)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center',
            boxShadow: '0 2px 8px rgba(0,0,0,0.5)',
          }}>
            {preparing ? <Loader2 size={16} className="animate-spin" /> : <Camera size={16} />}
          </span>
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={(e) => pickPhoto(e.target.files?.[0])}
        />
        {shownPhoto && (
          <button
            type="button"
            onClick={() => setPhoto(null)}
            disabled={busy}
            style={{ display: 'flex', alignItems: 'center', gap: '6px', background: 'none', border: 'none', color: 'var(--text-secondary)', fontSize: 'var(--text-sm)', cursor: 'pointer', padding: '4px' }}
          >
            <Trash2 size={14} /> Remove photo
          </button>
        )}
      </div>

      {/* Name */}
      <div style={{ flex: '1 1 220px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: '10px' }}>
        <label htmlFor="profile-name" style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--text-secondary)' }}>
          Your name
        </label>
        <input
          id="profile-name"
          value={name}
          maxLength={40}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && changed && !busy) save(); }}
          placeholder="Your name"
          autoComplete="name"
          style={{
            width: '100%', boxSizing: 'border-box', padding: '12px 14px', borderRadius: 'var(--radius-md)',
            border: '1px solid var(--border)', backgroundColor: 'var(--surface-elevated)', color: 'var(--text-primary)',
            fontSize: '16px', /* 16px stops phones from zooming in */ outline: 'none',
          }}
        />
        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {user.email}
        </div>
        <button
          type="button"
          onClick={save}
          disabled={!changed || busy}
          className="hover-lift"
          style={{
            alignSelf: 'flex-start', display: 'flex', alignItems: 'center', gap: '8px', padding: '11px 22px',
            borderRadius: 'var(--radius-full)', border: 'none', fontWeight: 700, fontSize: '14px',
            backgroundColor: changed ? 'var(--brand-red)' : 'var(--surface-elevated)',
            color: changed ? '#fff' : 'var(--text-muted)',
            cursor: !changed || busy ? 'default' : 'pointer',
            opacity: busy ? 0.7 : 1,
          }}
        >
          {saving ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}
          {saving ? 'Saving…' : 'Save changes'}
        </button>
      </div>
    </div>
  );
};
