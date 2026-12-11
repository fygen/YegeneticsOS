# CVauto Optional Lazy Cloudflare Edge Hub (4.5G TURN + Lobby Matchmake)

Bu klasör tamamen **opsiyonel** bir yardımcıdır:
- Yüklemeseniz bile CVauto, **Faz 11B** içindeki yerel LAN + ücretsiz Google/Cloudflare STUN + Trystero P2P altyapısıyla %100 çalışır.
- Yalnızca mobil 4.5G/CGNAT arkasındaki kullanıcıların doğrudan P2P bağlantısı takıldığında (`4 sn`) veya lobi kanalları viral yük altında arka arkaya dolduğunda tembel (lazy) şekilde çağrılır.
- Cloudflare ücretsiz kotası (`100.000 istek/gün` + `1 TB/ay` TURN) aşılırsa veya Worker erişilemezse istemci **otomatik 15 dakikalık devre kesici** ile sessizce bağımsız P2P moduna döner.

## 2 Dakikada Ücretsiz Kurulum

1. Cloudflare hesabınızda **Calls -> TURN Keys** altından ücretsiz bir TURN anahtarı oluşturun (`Key ID` + `API Token`).
2. Bu klasörde deploy edin:
   ```bash
   cd workers/edge-hub
   npx wrangler login
   npx wrangler secret put CF_TURN_KEY_ID
   npx wrangler secret put CF_TURN_API_TOKEN
   npx wrangler deploy
   ```
3. Üretilen `https://cvauto-edge-hub.<kullanici>.workers.dev` adresini oyun içinde **Ağ Çekmecesi -> Global Lobi -> Opsiyonel 4.5G TURN / Edge Hub** alanına yapıştırın (veya build sırasında `PUBLIC_EDGE_HUB_URL` çevre değişkeniyle verin).
