import React from 'react';
import { BRAND_NAME } from '../constants/brand';

// Logo path - using public assets folder
const LOGO_PATH = '/metrya-logo.svg';

/**
 * Brand Component - Single reusable logo component
 * 
 * Props:
 * - variant: 'full' (icon + text) | 'icon' (icon only)
 * - size: 'auth' (56px) | 'header' (36px) | 'mobile' (32px)
 * - centered: boolean - center the logo
 * - darkMode: boolean - adjust text for dark backgrounds
 */

const Brand = ({ 
  variant = 'full', 
  size = 'header', 
  centered = false,
  darkMode = false,
  className = ''
}) => {
  // Size configurations (height in pixels) - FINAL
  const sizeMap = {
    auth: 56,      // Login, Signup, Welcome, Email Verification, Reset Password
    header: 36,    // Desktop header
    mobile: 32     // Mobile header icon-only
  };

  // Font size mapping
  const fontSizeMap = {
    auth: '32px',
    header: '22px',
    mobile: '20px'
  };

  const height = sizeMap[size] || sizeMap.header;
  const fontSize = fontSizeMap[size] || fontSizeMap.header;
  
  const containerStyle = {
    display: 'flex',
    alignItems: 'center',
    gap: '10px', // 8-10px gap between icon and text
    justifyContent: centered ? 'center' : 'flex-start'
  };

  const logoImageStyle = {
    height: `${height}px`,
    width: 'auto',
    objectFit: 'contain',
    borderRadius: '6px',
    flexShrink: 0
  };

  const textStyle = {
    fontFamily: "'Satoshi', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', sans-serif",
    fontWeight: 700,
    fontSize: fontSize,
    color: darkMode ? '#ffffff' : 'var(--text-primary, #1a2b3c)',
    letterSpacing: '-0.02em',
    margin: 0,
    whiteSpace: 'nowrap'
  };

  // For icon-only variant, just show the logo image
  if (variant === 'icon') {
    return (
      <div style={containerStyle} className={className}>
        <img 
          src={LOGO_PATH} 
          alt={BRAND_NAME} 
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
        alt={BRAND_NAME} 
        style={logoImageStyle}
      />
      <span style={textStyle}>{BRAND_NAME}</span>
    </div>
  );
};
};

/**
 * Responsive Brand for header - switches between full and icon based on screen size
 * Desktop (>=768px): full logo at 36px
 * Mobile (<768px): icon-only at 32px
 */
export const ResponsiveBrand = ({ darkMode = false, className = '' }) => {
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
    <Brand 
      variant={isMobile ? 'icon' : 'full'} 
      size={isMobile ? 'mobile' : 'header'}
      darkMode={darkMode}
      className={className}
    />
  );
};

export default Brand;
