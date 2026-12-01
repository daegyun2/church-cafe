// 첨단겨자씨교회 라오카페 백그라운드 Web Push Service Worker
self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// 서버(POS 호출)에서 백그라운드 푸시가 도착했을 때 알림 팝업 표시
self.addEventListener('push', (event) => {
  let payload = {
    title: '☕ 음료가 완성되었어요!',
    body: '4층 라오카페 픽업대에서 음료를 수령해 주세요.',
    url: '/order',
    tag: 'church-cafe-pickup',
  };

  try {
    if (event.data) {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    }
  } catch {
    if (event.data) {
      payload.body = event.data.text();
    }
  }

  const options = {
    body: payload.body,
    icon: '/chiikawa/chiikawa.png',
    badge: '/chiikawa/chiikawa.png',
    tag: payload.tag || 'church-cafe-pickup',
    renotify: true,
    requireInteraction: true,
    vibrate: [300, 120, 300, 120, 400],
    data: {
      url: payload.url || '/order',
    },
  };

  event.waitUntil(self.registration.showNotification(payload.title, options));
});

// 알림 팝업을 터치했을 때 열려 있는 /order 탭으로 이동하거나 새로 열기
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/order';

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if (client.url.includes('/order') && 'focus' in client) {
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
      })
  );
});

