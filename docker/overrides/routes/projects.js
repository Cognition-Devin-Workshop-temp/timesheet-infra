const express = require('express');
const router = express.Router();
const Joi = require('joi');
const { getDatabase } = require('../database/init');
const { authenticate } = require('../middleware/auth');

const projectSchema = Joi.object({
  name: Joi.string().min(1).max(100).required(),
  description: Joi.string().max(500).allow('', null),
  client_id: Joi.number().integer().allow(null),
  start_date: Joi.string().isoDate().allow('', null),
  status: Joi.string().valid('active', 'completed', 'on-hold').default('active')
});

// Helper to run db queries as promises
function dbAll(sql, params = []) {
  return new Promise((resolve, reject) => {
    getDatabase().all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows || []);
    });
  });
}

function dbGet(sql, params = []) {
  return new Promise((resolve, reject) => {
    getDatabase().get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
}

function dbRun(sql, params = []) {
  return new Promise((resolve, reject) => {
    getDatabase().run(sql, params, function(err) {
      if (err) reject(err);
      else resolve({ lastID: this.lastID, changes: this.changes });
    });
  });
}

// GET all projects for authenticated user
router.get('/', authenticate, async (req, res) => {
  try {
    const projects = await dbAll('SELECT * FROM projects WHERE user_email = ?', [req.user.email]);
    res.json(projects);
  } catch (error) {
    console.error('Get projects error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET a specific project
router.get('/:id', authenticate, async (req, res) => {
  try {
    const project = await dbGet('SELECT * FROM projects WHERE id = ?', [req.params.id]);
    if (!project || project.user_email !== req.user.email) {
      return res.status(404).json({ error: 'Project not found' });
    }
    res.json(project);
  } catch (error) {
    console.error('Get project error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST create a new project
router.post('/', authenticate, async (req, res) => {
  try {
    const { error, value } = projectSchema.validate(req.body);
    if (error) return res.status(400).json({ error: error.details[0].message });

    // Verify client belongs to user if client_id is provided
    if (value.client_id) {
      const client = await dbGet('SELECT * FROM clients WHERE id = ?', [value.client_id]);
      if (!client || client.user_email !== req.user.email) {
        return res.status(400).json({ error: 'Invalid client' });
      }
    }

    const result = await dbRun(
      'INSERT INTO projects (name, description, client_id, start_date, status, user_email) VALUES (?, ?, ?, ?, ?, ?)',
      [value.name, value.description || null, value.client_id || null, value.start_date || null, value.status || 'active', req.user.email]
    );

    const project = await dbGet('SELECT * FROM projects WHERE id = ?', [result.lastID]);
    res.status(201).json(project);
  } catch (error) {
    console.error('Create project error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// PUT update a project
router.put('/:id', authenticate, async (req, res) => {
  try {
    const existing = await dbGet('SELECT * FROM projects WHERE id = ?', [req.params.id]);
    if (!existing || existing.user_email !== req.user.email) {
      return res.status(404).json({ error: 'Project not found' });
    }

    const { error, value } = projectSchema.validate(req.body);
    if (error) return res.status(400).json({ error: error.details[0].message });

    // Verify client belongs to user if client_id is provided
    if (value.client_id) {
      const client = await dbGet('SELECT * FROM clients WHERE id = ?', [value.client_id]);
      if (!client || client.user_email !== req.user.email) {
        return res.status(400).json({ error: 'Invalid client' });
      }
    }

    const updates = [];
    const params = [];

    if (value.name !== undefined) { updates.push('name = ?'); params.push(value.name); }
    if (value.description !== undefined) { updates.push('description = ?'); params.push(value.description); }
    if (value.client_id !== undefined) { updates.push('client_id = ?'); params.push(value.client_id); }
    if (value.start_date !== undefined) { updates.push('start_date = ?'); params.push(value.start_date); }
    if (value.status !== undefined) { updates.push('status = ?'); params.push(value.status); }

    updates.push('updated_at = CURRENT_TIMESTAMP');
    params.push(req.params.id);

    await dbRun(`UPDATE projects SET ${updates.join(', ')} WHERE id = ?`, params);

    const project = await dbGet('SELECT * FROM projects WHERE id = ?', [req.params.id]);
    res.json(project);
  } catch (error) {
    console.error('Update project error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// DELETE a project
router.delete('/:id', authenticate, async (req, res) => {
  try {
    const existing = await dbGet('SELECT * FROM projects WHERE id = ?', [req.params.id]);
    if (!existing || existing.user_email !== req.user.email) {
      return res.status(404).json({ error: 'Project not found' });
    }

    await dbRun('DELETE FROM projects WHERE id = ?', [req.params.id]);
    res.status(204).send();
  } catch (error) {
    console.error('Delete project error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
