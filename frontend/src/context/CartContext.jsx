import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import API from '../utils/api';
import { useAuth } from './AuthContext';

const CartContext = createContext();

export const CartProvider = ({ children }) => {
  const [cart, setCart] = useState([]);
  const [loading, setLoading] = useState(true);
  const { user } = useAuth();

  const fetchCart = useCallback(async () => {
    const token = localStorage.getItem('token');
    const isLocalFallback = !user?._id || String(user._id).startsWith('guest_');
    if (!user || !token || isLocalFallback) {
      setCart([]);
      setLoading(false);
      return;
    }
    try {
      const res = await API.get('/profile/me');
      setCart(res.data?.user?.cart || []);
    } catch (err) {
      console.error('Fetch cart error:', err);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    fetchCart();
  }, [fetchCart]);

  const toggleCartItem = useCallback(async (noteId) => {
    try {
      const res = await API.post('/profile/cart/toggle', { noteId });
      if (Array.isArray(res.data?.cart)) {
        setCart(res.data.cart);
      } else {
        await fetchCart();
      }
      return res.data.message;
    } catch (err) {
      console.error('Toggle cart error:', err);
      throw err;
    }
  }, [fetchCart]);

  const isInCart = useCallback((noteId) => {
    return cart.some((item) => String(item?._id || item) === String(noteId));
  }, [cart]);

  const clearCart = useCallback(() => setCart([]), []);

  return (
    <CartContext.Provider value={{ cart, loading, toggleCartItem, isInCart, fetchCart, clearCart }}>
      {children}
    </CartContext.Provider>
  );
};

export const useCart = () => {
  const context = useContext(CartContext);
  if (!context) {
    throw new Error('useCart must be used within CartProvider');
  }
  return context;
};
