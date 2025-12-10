import React, { useState, useEffect } from 'react';
import './Toast.css';

let toastQueue = [];
let listeners = [];

const notify = (message, type = 'success') => {
  const id = Date.now();
  toastQueue.push({ id, message, type });
  listeners.forEach(listener => listener([...toastQueue]));
  
  setTimeout(() => {
    toastQueue = toastQueue.filter(t => t.id !== id);
    listeners.forEach(listener => listener([...toastQueue]));
  }, 3000);
};

export const toast = {
  success: (message) => notify(message, 'success'),
  error: (message) => notify(message, 'error'),
  info: (message) => notify(message, 'info')
};

export function ToastContainer() {
  const [toasts, setToasts] = useState([]);

  useEffect(() => {
    listeners.push(setToasts);
    return () => {
      listeners = listeners.filter(l => l !== setToasts);
    };
  }, []);

  return (
    <div className="toast-container">
      {toasts.map(({ id, message, type }) => (
        <div key={id} className={`toast toast-${type}`}>
          <span className="toast-icon">
            {type === 'success' && '✓'}
            {type === 'error' && '✕'}
            {type === 'info' && 'ℹ'}
          </span>
          <span className="toast-message">{message}</span>
        </div>
      ))}
    </div>
  );
}