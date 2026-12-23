const BASE_URL = '';

const getAuthHeaders = () => {
  const token = localStorage.getItem('securepharma_token');
  return token ? { Authorization: `Bearer ${token}` } : {};
};

const handleResponse = async (res) => {
  try {
    const data = await res.json();
    return data;
  } catch (err) {
    return { success: false, message: 'Invalid response from server.' };
  }
};

export const api = {
  // Auth
  async register(formData) {
    const res = await fetch(`${BASE_URL}/api/auth/register`, {
      method: 'POST',
      body: formData,
    });
    return handleResponse(res);
  },

  async login(email, password) {
    const res = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    return handleResponse(res);
  },

  async logout() {
    const res = await fetch(`${BASE_URL}/api/auth/logout`, {
      method: 'POST',
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async getMe() {
    const res = await fetch(`${BASE_URL}/api/auth/me`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async forgotPassword(email) {
    const res = await fetch(`${BASE_URL}/api/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    return handleResponse(res);
  },

  async resetPassword(token, newPassword) {
    const res = await fetch(`${BASE_URL}/api/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, newPassword }),
    });
    return handleResponse(res);
  },

  async getVerificationStatus(query) {
    const params = new URLSearchParams(query);
    const res = await fetch(`${BASE_URL}/api/auth/verification-status?${params}`);
    return handleResponse(res);
  },

  // Organizations
  async getOrganizations(params = {}) {
    const query = new URLSearchParams(params);
    const res = await fetch(`${BASE_URL}/api/organizations?${query}`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async getOrganizationById(id) {
    const res = await fetch(`${BASE_URL}/api/organizations/${id}`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async updateOrganization(id, data) {
    const res = await fetch(`${BASE_URL}/api/organizations/${id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify(data),
    });
    return handleResponse(res);
  },

  async updateOrganizationStatus(id, status, reason) {
    const res = await fetch(`${BASE_URL}/api/organizations/${id}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify({ status, reason }),
    });
    return handleResponse(res);
  },

  // Licenses
  async getLicenses(params = {}) {
    let queryString = '';
    if (typeof params === 'string') {
      queryString = `status=${encodeURIComponent(params)}`;
    } else if (params && typeof params === 'object') {
      const cleanParams = {};
      Object.keys(params).forEach((key) => {
        if (params[key] !== undefined && params[key] !== null && params[key] !== '') {
          cleanParams[key] = params[key];
        }
      });
      queryString = new URLSearchParams(cleanParams).toString();
    }
    const res = await fetch(`${BASE_URL}/api/licenses${queryString ? `?${queryString}` : ''}`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async getLicenseById(id) {
    const res = await fetch(`${BASE_URL}/api/licenses/${encodeURIComponent(id)}`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async getLicenseDocumentBlob(id) {
    const res = await fetch(`${BASE_URL}/api/licenses/${encodeURIComponent(id)}/document`, {
      headers: { ...getAuthHeaders() },
    });
    if (!res.ok) {
      const errorData = await handleResponse(res);
      throw new Error(errorData.message || 'Failed to fetch protected document.');
    }
    const blob = await res.blob();
    const contentType = res.headers.get('Content-Type') || blob.type || 'application/octet-stream';
    const disposition = res.headers.get('Content-Disposition') || '';
    const match = disposition.match(/filename="?([^"]+)"?/i);
    const fileName = match ? match[1] : null;
    return { blobUrl: URL.createObjectURL(blob), contentType, size: blob.size, fileName };
  },

  async validateLicense(id) {
    const res = await fetch(`${BASE_URL}/api/licenses/${encodeURIComponent(id)}/validate`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async createLicense(formData) {
    const res = await fetch(`${BASE_URL}/api/licenses`, {
      method: 'POST',
      headers: { ...getAuthHeaders() },
      body: formData,
    });
    return handleResponse(res);
  },

  async approveLicense(id, remarks) {
    const res = await fetch(`${BASE_URL}/api/licenses/${encodeURIComponent(id)}/approve`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify({ remarks }),
    });
    return handleResponse(res);
  },

  async rejectLicense(id, reason) {
    const res = await fetch(`${BASE_URL}/api/licenses/${encodeURIComponent(id)}/reject`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify({ reason }),
    });
    return handleResponse(res);
  },

  // Products
  async getProducts(params = {}) {
    const query = new URLSearchParams(params);
    const res = await fetch(`${BASE_URL}/api/products?${query}`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async getProductById(id) {
    const res = await fetch(`${BASE_URL}/api/products/${id}`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async createProduct(data) {
    const res = await fetch(`${BASE_URL}/api/products`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify(data),
    });
    return handleResponse(res);
  },

  async updateProduct(id, data) {
    const res = await fetch(`${BASE_URL}/api/products/${id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify(data),
    });
    return handleResponse(res);
  },

  async deleteProduct(id) {
    const res = await fetch(`${BASE_URL}/api/products/${id}`, {
      method: 'DELETE',
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  // Batches
  async getBatches(params = {}) {
    const query = new URLSearchParams(params);
    const res = await fetch(`${BASE_URL}/api/batches?${query}`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async getBatchById(id) {
    const res = await fetch(`${BASE_URL}/api/batches/${id}`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async createBatch(data) {
    const res = await fetch(`${BASE_URL}/api/batches`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify(data),
    });
    return handleResponse(res);
  },

  async updateBatchStatus(id, status, reason) {
    const res = await fetch(`${BASE_URL}/api/batches/${id}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify({ status, reason }),
    });
    return handleResponse(res);
  },

  // Supply Chain
  async getEvents(params = {}) {
    const query = new URLSearchParams(params);
    const res = await fetch(`${BASE_URL}/api/supply-chain/events?${query}`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async getBatchEvents(batchId) {
    const res = await fetch(`${BASE_URL}/api/supply-chain/batches/${batchId}`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async recordEvent(data) {
    const res = await fetch(`${BASE_URL}/api/supply-chain/events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify(data),
    });
    return handleResponse(res);
  },

  // Distributor
  async getDistributorDashboard() {
    const res = await fetch(`${BASE_URL}/api/distributor/dashboard`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async getDistributorBatches(params = {}) {
    const query = new URLSearchParams(params);
    const res = await fetch(`${BASE_URL}/api/distributor/batches?${query}`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async getDistributorInventory(params = {}) {
    const query = new URLSearchParams(params);
    const res = await fetch(`${BASE_URL}/api/distributor/inventory?${query}`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async getDistributorTransfers(params = {}) {
    const query = new URLSearchParams(params);
    const res = await fetch(`${BASE_URL}/api/distributor/transfers?${query}`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async receiveDistributorBatch(data) {
    const res = await fetch(`${BASE_URL}/api/distributor/transfers/receive`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify(data),
    });
    return handleResponse(res);
  },

  async dispatchDistributorBatch(data) {
    const res = await fetch(`${BASE_URL}/api/distributor/transfers/dispatch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify(data),
    });
    return handleResponse(res);
  },

  async getDistributorOrders(params = {}) {
    const query = new URLSearchParams(params);
    const res = await fetch(`${BASE_URL}/api/distributor/orders?${query}`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async getDistributorOrderById(orderId) {
    const res = await fetch(`${BASE_URL}/api/distributor/orders/${encodeURIComponent(orderId)}`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async updateDistributorOrderStatus(orderId, status, notes) {
    const res = await fetch(`${BASE_URL}/api/distributor/orders/${encodeURIComponent(orderId)}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify({ status, notes }),
    });
    return handleResponse(res);
  },

  // Admin
  async getAdminDashboard() {
    const res = await fetch(`${BASE_URL}/api/admin/dashboard`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async getAdminUsers(params = {}) {
    const query = new URLSearchParams(params);
    const res = await fetch(`${BASE_URL}/api/admin/users?${query}`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async getAdminUserById(id) {
    const res = await fetch(`${BASE_URL}/api/admin/users/${encodeURIComponent(id)}`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async updateAdminUserStatus(id, accountStatus, reason = '') {
    const res = await fetch(`${BASE_URL}/api/admin/users/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify({ accountStatus, reason }),
    });
    return handleResponse(res);
  },

  async getAdminBatches(params = {}) {
    let queryString = '';
    if (params && typeof params === 'object') {
      const cleanParams = {};
      Object.keys(params).forEach((key) => {
        if (params[key] !== undefined && params[key] !== null && params[key] !== '') {
          cleanParams[key] = params[key];
        }
      });
      queryString = new URLSearchParams(cleanParams).toString();
    }
    const res = await fetch(`${BASE_URL}/api/admin/batches${queryString ? `?${queryString}` : ''}`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async getAdminBatchById(id) {
    const res = await fetch(`${BASE_URL}/api/admin/batches/${encodeURIComponent(id)}`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async updateAdminBatchStatus(id, status, reason = '') {
    const res = await fetch(`${BASE_URL}/api/admin/batches/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify({ status, reason }),
    });
    return handleResponse(res);
  },

  // Pharmacy
  async getPharmacyDashboard() {
    const res = await fetch(`${BASE_URL}/api/pharmacy/dashboard`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async getPharmacyMedicines(params = {}) {
    const query = new URLSearchParams(params);
    const res = await fetch(`${BASE_URL}/api/pharmacy/medicines?${query}`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async getPharmacyReceivedBatches(params = {}) {
    const query = new URLSearchParams(params);
    const res = await fetch(`${BASE_URL}/api/pharmacy/received?${query}`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async receivePharmacyBatch(data) {
    const res = await fetch(`${BASE_URL}/api/pharmacy/transfers/receive`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify(data),
    });
    return handleResponse(res);
  },

  async getPharmacyHistory(params = {}) {
    const query = new URLSearchParams(params);
    const res = await fetch(`${BASE_URL}/api/pharmacy/history?${query}`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },


  // Cart
  async getPharmacyCart() {
    const res = await fetch(`${BASE_URL}/api/pharmacy/cart`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async addPharmacyCartItem(data) {
    const res = await fetch(`${BASE_URL}/api/pharmacy/cart/items`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify(data),
    });
    return handleResponse(res);
  },

  async updatePharmacyCartItem(itemId, quantity) {
    const res = await fetch(`${BASE_URL}/api/pharmacy/cart/items/${encodeURIComponent(itemId)}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify({ quantity }),
    });
    return handleResponse(res);
  },

  async removePharmacyCartItem(itemId) {
    const res = await fetch(`${BASE_URL}/api/pharmacy/cart/items/${encodeURIComponent(itemId)}`, {
      method: 'DELETE',
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async clearPharmacyCart() {
    const res = await fetch(`${BASE_URL}/api/pharmacy/cart`, {
      method: 'DELETE',
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  // Orders
  async getOrders(params = {}) {
    const query = new URLSearchParams(params);
    const res = await fetch(`${BASE_URL}/api/orders?${query}`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async getOrderById(id) {
    const res = await fetch(`${BASE_URL}/api/orders/${encodeURIComponent(id)}`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async createOrder(data) {
    const res = await fetch(`${BASE_URL}/api/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify(data),
    });
    return handleResponse(res);
  },

  async cancelOrder(id) {
    const res = await fetch(`${BASE_URL}/api/orders/${encodeURIComponent(id)}/cancel`, {
      method: 'PATCH',
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },


  // Verification
  async verifyProduct(identifier) {
    const res = await fetch(`${BASE_URL}/api/verify/${encodeURIComponent(identifier)}`);
    return handleResponse(res);
  },

  async submitScan(data) {
    const res = await fetch(`${BASE_URL}/api/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    return handleResponse(res);
  },

  // Backward compatibility
  async trackBatchPublic(batchNumber) {
    return this.verifyProduct(batchNumber);
  },

  // Notifications
  async getNotifications(params = {}) {
    const query = new URLSearchParams(params);
    const res = await fetch(`${BASE_URL}/api/notifications?${query}`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async markNotificationRead(id) {
    const res = await fetch(`${BASE_URL}/api/notifications/${id}/read`, {
      method: 'PATCH',
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async markAllNotificationsRead() {
    const res = await fetch(`${BASE_URL}/api/notifications/read-all`, {
      method: 'PATCH',
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  // Audit Logs (Admin Audit & Blockchain Monitoring)
  async getAuditLogs(params = {}) {
    let queryString = '';
    if (params && typeof params === 'object') {
      const cleanParams = {};
      Object.keys(params).forEach((key) => {
        if (params[key] !== undefined && params[key] !== null && params[key] !== '') {
          cleanParams[key] = params[key];
        }
      });
      queryString = new URLSearchParams(cleanParams).toString();
    }
    const res = await fetch(`${BASE_URL}/api/admin/audit${queryString ? `?${queryString}` : ''}`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async getAuditLogById(id) {
    const res = await fetch(`${BASE_URL}/api/admin/audit/${encodeURIComponent(id)}`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  // On-Chain Blockchain Ledger (Direct EVM & Smart Contract Ledger)
  async getBlockchainLedger(params = {}) {
    let queryString = '';
    if (params && typeof params === 'object') {
      const cleanParams = {};
      Object.keys(params).forEach((key) => {
        if (params[key] !== undefined && params[key] !== null && params[key] !== '') {
          cleanParams[key] = params[key];
        }
      });
      queryString = new URLSearchParams(cleanParams).toString();
    }
    const res = await fetch(`${BASE_URL}/api/admin/audit/ledger${queryString ? `?${queryString}` : ''}`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  async getBlockchainTxDetails(txHash) {
    const res = await fetch(`${BASE_URL}/api/admin/audit/ledger/tx/${encodeURIComponent(txHash)}`, {
      headers: { ...getAuthHeaders() },
    });
    return handleResponse(res);
  },

  // Health
  async checkHealth() {
    try {
      const res = await fetch(`${BASE_URL}/api/health`);
      return handleResponse(res);
    } catch {
      return { success: false, message: 'Backend unreachable.' };
    }
  },
};

export default api;

