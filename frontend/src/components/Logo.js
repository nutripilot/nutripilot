import React from 'react';

// Logo path - using public assets folder
const LOGO_PATH = '/nutripilot.svg';

/**
 * NutriPilot Logo Component
 * 
 * Usage:
 * - Header Desktop: <Logo variant="full" size="md" />
 * - Header Mobile: <Logo variant="icon" size="sm" />
 * - Auth Pages: <Logo variant="full" size="lg" centered />
 * 
 * Props:
 * - variant: 'full' (icon + text) | 'icon' (icon only)
 * - size: 'sm' (24px) | 'md' (28-32px) | 'lg' (40px)
 * - centered: boolean - center the logo
 * - darkMode: boolean - adjust for dark backgrounds
 */

const Logo = ({ 
  variant = 'full', 
  size = 'md', 
  centered = false,
  darkMode = false,
  className = ''
}) => {
  // Size configurations (height in pixels)
  const sizeMap = {
    sm: 24,
    md: 30,  // Target: 28-32px
    lg: 40
  };

  const height = sizeMap[size] || sizeMap.md;
  
  const containerStyle = {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    justifyContent: centered ? 'center' : 'flex-start'
  };

  const logoImageStyle = {
    height: `${height}px`,
    width: 'auto',
    objectFit: 'contain',
    borderRadius: '8px'
  };

  const textStyle = {
    fontFamily: "'Satoshi', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', sans-serif",
    fontWeight: 700,
    fontSize: size === 'lg' ? '24px' : size === 'md' ? '20px' : '16px',
    color: darkMode ? '#ffffff' : 'var(--text-primary, #1a2b3c)',
    letterSpacing: '-0.02em',
    margin: 0
  };

  // For icon-only variant, we just show the logo image
  if (variant === 'icon') {
    return (
      <div style={containerStyle} className={className}>
        <img 
          src={LOGO_PATH} 
          alt="NutriPilot" 
          style={logoImageStyle}
        />
      </div>
    );
  }

  // Full variant: logo image + text
  return (
    <div style={containerStyle} className={className}>
      <img 
        src={LOGO_PATH} 
        alt="NutriPilot" 
        style={logoImageStyle}
      />
      <span style={textStyle}>Nutripilot</span>
    </div>
  );
};

// Responsive Logo component that switches between full and icon based on screen size
export const ResponsiveLogo = ({ darkMode = false, className = '' }) => {
  const [isMobile, setIsMobile] = React.useState(false);

  React.useEffect(() => {
    const checkMobile = () => {
      setIsMobile(window.innerWidth < 768);
    };
    
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  return (
    <Logo 
      variant={isMobile ? 'icon' : 'full'} 
      size="md"
      darkMode={darkMode}
      className={className}
    />
  );
};

export default Logo;
