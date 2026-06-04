process.env.DB_MODE = 'sqlite';
process.env.JWT_SECRET = 'test-secret';

const request = require('supertest');
const { app } = require('../lambda');

let authToken;
let testClientId;
let testProjectId;

beforeAll(async () => {
  // Login to get auth token
  const loginRes = await request(app)
    .post('/api/auth/login')
    .send({ email: 'test@example.com' });
  authToken = loginRes.body.token;

  // Create a test client for client assignment tests
  const clientRes = await request(app)
    .post('/api/clients')
    .set('Authorization', `Bearer ${authToken}`)
    .send({ name: 'Test Client' });
  testClientId = clientRes.body.id;
});

describe('POST /api/projects', () => {
  it('should create a project with all fields', async () => {
    const res = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        name: 'Full Project',
        description: 'A complete project',
        client_id: testClientId,
        start_date: '2024-01-15',
        status: 'active'
      });

    expect(res.status).toBe(201);
    expect(res.body).toHaveProperty('id');
    expect(res.body.name).toBe('Full Project');
    expect(res.body.description).toBe('A complete project');
    expect(res.body.client_id).toBe(testClientId);
    expect(res.body.start_date).toMatch(/^2024-01-15/);
    expect(res.body.status).toBe('active');
    expect(res.body.user_email).toBe('test@example.com');
    testProjectId = res.body.id;
  });

  it('should create a project with minimal fields (name only)', async () => {
    const res = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ name: 'Minimal Project' });

    expect(res.status).toBe(201);
    expect(res.body.name).toBe('Minimal Project');
    expect(res.body.status).toBe('active');
  });

  it('should reject missing name', async () => {
    const res = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ description: 'No name provided' });

    expect(res.status).toBe(400);
  });

  it('should reject invalid status value', async () => {
    const res = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ name: 'Bad Status', status: 'invalid' });

    expect(res.status).toBe(400);
  });

  it('should reject request without auth token', async () => {
    const res = await request(app)
      .post('/api/projects')
      .send({ name: 'No Auth' });

    expect(res.status).toBe(401);
  });
});

describe('GET /api/projects', () => {
  it('should return all projects for authenticated user', async () => {
    const res = await request(app)
      .get('/api/projects')
      .set('Authorization', `Bearer ${authToken}`);

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBeGreaterThanOrEqual(2);
  });

  it('should return empty array when no projects exist', async () => {
    // Login as a different user with no projects
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'empty@example.com' });
    const emptyToken = loginRes.body.token;

    const res = await request(app)
      .get('/api/projects')
      .set('Authorization', `Bearer ${emptyToken}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it('should reject request without auth token', async () => {
    const res = await request(app)
      .get('/api/projects');

    expect(res.status).toBe(401);
  });
});

describe('GET /api/projects/:id', () => {
  it('should return a specific project', async () => {
    const res = await request(app)
      .get(`/api/projects/${testProjectId}`)
      .set('Authorization', `Bearer ${authToken}`);

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(testProjectId);
    expect(res.body.name).toBe('Full Project');
  });

  it('should return 404 for non-existent project', async () => {
    const res = await request(app)
      .get('/api/projects/non-existent-id')
      .set('Authorization', `Bearer ${authToken}`);

    expect(res.status).toBe(404);
  });

  it('should reject request without auth token', async () => {
    const res = await request(app)
      .get(`/api/projects/${testProjectId}`);

    expect(res.status).toBe(401);
  });
});

describe('PUT /api/projects/:id', () => {
  it('should update project fields', async () => {
    const res = await request(app)
      .put(`/api/projects/${testProjectId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        name: 'Updated Project',
        description: 'Updated description',
        start_date: '2024-06-01',
        status: 'active'
      });

    expect(res.status).toBe(200);
    expect(res.body.name).toBe('Updated Project');
    expect(res.body.description).toBe('Updated description');
  });

  it('should update status to completed', async () => {
    const res = await request(app)
      .put(`/api/projects/${testProjectId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        name: 'Updated Project',
        status: 'completed'
      });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('completed');
  });

  it('should return 404 for non-existent project', async () => {
    const res = await request(app)
      .put('/api/projects/non-existent-id')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ name: 'Does not exist', status: 'active' });

    expect(res.status).toBe(404);
  });

  it('should reject invalid status', async () => {
    const res = await request(app)
      .put(`/api/projects/${testProjectId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ name: 'Bad Status', status: 'bad-value' });

    expect(res.status).toBe(400);
  });
});


describe('DELETE /api/projects/:id', () => {
  it('should delete a project', async () => {
    // Create a project to delete
    const createRes = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ name: 'To Delete' });
    const deleteId = createRes.body.id;

    const res = await request(app)
      .delete(`/api/projects/${deleteId}`)
      .set('Authorization', `Bearer ${authToken}`);

    expect(res.status).toBe(204);

    // Verify it's gone
    const getRes = await request(app)
      .get(`/api/projects/${deleteId}`)
      .set('Authorization', `Bearer ${authToken}`);
    expect(getRes.status).toBe(404);
  });

  it('should return 404 for non-existent project', async () => {
    const res = await request(app)
      .delete('/api/projects/non-existent-id')
      .set('Authorization', `Bearer ${authToken}`);

    expect(res.status).toBe(404);
  });

  it('should reject request without auth token', async () => {
    const res = await request(app)
      .delete(`/api/projects/${testProjectId}`);

    expect(res.status).toBe(401);
  });
});
