import supertest from 'supertest';
import config from 'config';
import { hashSync } from 'bcrypt';
import { jest } from '@jest/globals';
import app from '../app.js';
import { db } from '../src/services/db.js';
import Utils from '../src/utility/utils.js';

const ALLOWED_STEAM_ID = '76561198000000001';
const REFUSED_STEAM_ID = '76561198000000002';
const PASSWORD = 'correct horse battery staple';
const API_KEY = 'A'.repeat(64);

const createUser = async (steamId, username) => {
  const result = await db.query('INSERT INTO user SET ?', [{
    steam_id: steamId,
    name: username,
    admin: 0,
    super_admin: 0,
    username,
    password: hashSync(PASSWORD, 10),
    api_key: Utils.encrypt(API_KEY)
  }]);
  return result.insertId;
};

const removeTestUsers = () =>
  db.query('DELETE FROM user WHERE steam_id IN (?)', [[ALLOWED_STEAM_ID, REFUSED_STEAM_ID]]);

describe('Authentication and authorization', () => {
  let ownerId;

  beforeAll(async () => {
    await removeTestUsers();
    ownerId = await createUser(ALLOWED_STEAM_ID, 'allowed_user');
    await createUser(REFUSED_STEAM_ID, 'refused_user');
  });

  afterAll(removeTestUsers);

  describe('Anonymous deletes', () => {
    let seasonId;
    let matchId;

    beforeAll(async () => {
      seasonId = (await db.query('INSERT INTO season SET ?', [{
        user_id: ownerId, name: 'Owned Season', start_date: '2026-01-01'
      }])).insertId;
      matchId = (await db.query('INSERT INTO `match` SET ?', [{
        user_id: ownerId, team1_string: 'One', team2_string: 'Two', max_maps: 1,
        title: 'Finished', skip_veto: 1, api_key: 'key', veto_mappool: 'de_dust2', cancelled: 1
      }])).insertId;
      const mapId = (await db.query('INSERT INTO map_stats SET ?', [{
        match_id: matchId, map_number: 0, map_name: 'de_dust2', start_time: '2026-01-01'
      }])).insertId;
      await db.query('INSERT INTO player_stats SET ?', [{
        match_id: matchId, map_id: mapId, steam_id: ALLOWED_STEAM_ID, name: 'Player'
      }]);
      await db.query('INSERT INTO player_stat_extras SET ?', [{
        match_id: matchId, map_id: mapId, player_steam_id: ALLOWED_STEAM_ID, player_name: 'Player',
        player_side: 'CT', round_number: 1, round_time: 1, weapon: 'ak47'
      }]);
    });

    afterAll(async () => {
      await db.query('DELETE FROM player_stat_extras WHERE match_id = ?', [matchId]);
      await db.query('DELETE FROM player_stats WHERE match_id = ?', [matchId]);
      await db.query('DELETE FROM map_stats WHERE match_id = ?', [matchId]);
      await db.query('DELETE FROM `match` WHERE id = ?', [matchId]);
      await db.query('DELETE FROM season WHERE id = ?', [seasonId]);
    });

    it('Should not delete a season.', async () => {
      await supertest(app).delete('/seasons/').send([{ season_id: seasonId }])
        .expect(302).expect('Location', '/auth/steam');
      expect(await db.query('SELECT id FROM season WHERE id = ?', [seasonId])).toHaveLength(1);
    });

    it('Should not delete player stats.', async () => {
      await supertest(app).delete('/playerstats/').send([{ match_id: matchId }])
        .expect(302).expect('Location', '/auth/steam');
      expect(await db.query('SELECT id FROM player_stats WHERE match_id = ?', [matchId])).toHaveLength(1);
    });

    it('Should not delete extra player stats.', async () => {
      await supertest(app).delete('/playerstatsextra/').send([{ match_id: matchId }])
        .expect(302).expect('Location', '/auth/steam');
      expect(await db.query('SELECT id FROM player_stat_extras WHERE match_id = ?', [matchId])).toHaveLength(1);
    });

    it('Should let the owner delete their own records.', async () => {
      const auth = { 'user-api': `${ownerId}:${API_KEY}` };
      await supertest(app).delete('/playerstatsextra/').set(auth).send([{ match_id: matchId }]).expect(200);
      expect(await db.query('SELECT id FROM player_stat_extras WHERE match_id = ?', [matchId])).toHaveLength(0);
      await supertest(app).delete('/playerstats/').set(auth).send([{ match_id: matchId }]).expect(200);
      expect(await db.query('SELECT id FROM player_stats WHERE match_id = ?', [matchId])).toHaveLength(0);
      await supertest(app).delete('/seasons/').set(auth).send([{ season_id: seasonId }]).expect(200);
      expect(await db.query('SELECT id FROM season WHERE id = ?', [seasonId])).toHaveLength(0);
    });
  });

  describe('Local login', () => {
    let consoleLog;

    // The /login error handler logs every refusal.
    beforeEach(() => {
      consoleLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    });

    afterEach(() => consoleLog.mockRestore());

    it('Should log in a user on the allowlist.', async () => {
      const request = supertest.agent(app);
      await request.post('/login').send({ username: 'allowed_user', password: PASSWORD }).expect(200);
      const res = await request.get('/isloggedin').expect(200);
      expect(res.body.steam_id).toBe(ALLOWED_STEAM_ID);
      expect(consoleLog).not.toHaveBeenCalled();
    });

    it('Should refuse a user who is not on the allowlist.', async () => {
      const res = await supertest(app).post('/login')
        .send({ username: 'refused_user', password: PASSWORD }).expect(401);
      expect(res.body.message).toBe('This Steam account is not allowed on this instance.');
      expect(consoleLog).toHaveBeenCalledWith(expect.objectContaining({ name: 'AuthenticationError' }));
    });

    it('Should not reveal allowlist status when the password is wrong.', async () => {
      const res = await supertest(app).post('/login')
        .send({ username: 'refused_user', password: 'wrong' }).expect(401);
      expect(res.body.message).toBe('Invalid username or password.');
      expect(consoleLog).toHaveBeenCalledWith(expect.objectContaining({ name: 'AuthenticationError' }));
    });
  });

  describe('Steam login', () => {
    it('Should send a refused user to the front end with the reason.', async () => {
      const usersBefore = await db.query('SELECT id FROM user');
      const request = supertest.agent(app);
      await request.get('/auth/steam/return').expect(302)
        .expect('Location', `${config.get('server.clientHome')}?loginError=not_allowed`);
      const res = await request.get('/isloggedin').expect(200);
      expect(res.body).toBe(false);
      expect(await db.query('SELECT id FROM user')).toEqual(usersBefore);
    });
  });
});
