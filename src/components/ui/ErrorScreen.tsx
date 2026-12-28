/** Shown instead of a blank or developer error page when something crashes */
export const ErrorScreen = () => (
  <div style={{ 
    height: '100vh', 
    display: 'flex', 
    flexDirection: 'column', 
    alignItems: 'center', 
    justifyContent: 'center',
    backgroundColor: 'var(--bg-primary)',
    color: 'var(--text-primary)',
    padding: '24px',
    textAlign: 'center'
  }}>
    <h1 style={{ color: 'var(--error)', marginBottom: '16px' }}>Something went wrong.</h1>
    <p style={{ color: 'var(--text-secondary)' }}>We're working on getting this fixed.</p>
    <button 
      onClick={() => window.location.reload()}
      style={{
        marginTop: '24px',
        padding: '12px 24px',
        backgroundColor: 'var(--accent-primary)',
        color: '#000',
        borderRadius: 'var(--radius-md)',
        fontWeight: 600,
      }}
    >
      Reload Application
    </button>
  </div>
);
