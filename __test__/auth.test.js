import supertest from 'supertest';
import { hashSync } from 'bcrypt';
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
});
