<p align="center">
  <img src="docs/images/banner.png" alt="Vendie — Make, Pick, Collect. 햄스터, 펭귄, 아기 호랑이, 자판기 캐릭터가 있는 파스텔 배너" width="100%">
</p>

<h1 align="center">Vendie</h1>

<p align="center">
  <b>나만의 미니 자판기에서 캐릭터 굿즈를 만들고, 가상 코인으로 뽑고, 3D 장식장에 모으는 웹 서비스</b><br>
  <a href="https://sodam-wd.github.io/vendie/"><b>▶ Vendie 열기</b></a>
</p>

<p align="center">
  <img alt="version" src="https://img.shields.io/badge/version-1.0.0-E8B9C9">
  <img alt="platform" src="https://img.shields.io/badge/platform-Web%20(GitHub%20Pages)-C8B8E0">
  <img alt="payment" src="https://img.shields.io/badge/real%20payment-none-B9D5C4">
</p>

---

## Vendie는 이런 서비스예요

Vendie는 **만들기 → 한정 재고로 팔기 → 뽑기 → 전시하기**가 한 바퀴로 이어지는 미니어처 토이숍입니다.

- 내 그림이나 사진으로 **굿즈 9종**을 만들고 360° 3D로 미리 봅니다.
- **자판기 3종**(확정형·선택형·완전 랜덤형)을 꾸며 가격과 재고를 정하고, 링크로 친구에게 공유합니다.
- 친구는 오늘 쓸 **가상 코인 예산**을 정하고 자판기에서 굿즈를 뽑습니다. 재고는 모든 이용자가 함께 쓰는 **한정 수량**이에요.
- 뽑은 굿즈는 3D **장식장**과 **My Room**에 전시하고, 링크로 자랑할 수 있습니다.

실제 결제는 없습니다. 코인은 모두 가상입니다.

![My Room — 3D 미니어처 방. 공방 작업대와 보관 상자를 눌러 이동합니다](docs/screenshots/room.png)

## 핵심 기능

### 1. 공방: 굿즈 9종 만들기
이미지 원본, 포토카드, 아크릴 키링, 아크릴 스탠드, 스티커, 원형 배지, 아크릴 블록, 폴라로이드, 아크릴 참.
PNG/JPG/WebP 이미지를 올리거나 기본 캐릭터·스티커 이미지를 고른 뒤 유형별 옵션을 정합니다. 키링·스탠드·스티커·참은 투명 PNG의 외곽선을 따라 모양이 만들어집니다. 만든 굿즈는 복제·수정할 수 있고, 투명 PNG로 내보낼 수 있습니다.

![공방 — 햄스터 이미지로 만든 아크릴 키링의 3D 미리보기](docs/screenshots/workshop-preview.png)

### 2. 자판기 Studio: 꾸미기
외부 면마다 색·재질(무광/유광/메탈)·패턴·이미지를 바꾸고, 간판 문구와 글꼴, 버튼, 창 투명도, 내부 조명, 선반, 스티커를 편집합니다. 정면·좌우·후면·자유 시점을 지원하고, 실행 취소/다시 실행과 자동 저장이 있습니다.

![자판기 Studio — 왼쪽 도구, 가운데 3D 자판기, 오른쪽 속성 패널](docs/screenshots/studio.png)

### 3. 관리: 가격·재고·공유 링크
상품마다 가격, 재고, 확률 가중치, 희귀도, 종류를 정합니다. 판매 중지/재개, 재입고, 판매 수량 확인, 공유 링크 켜기/끄기/새로 만들기를 할 수 있습니다.

![관리 — 공유 링크와 상품 등록 폼](docs/screenshots/manage.png)

### 4. 구매: 예산 → 뽑기 → 배출구 → 영수증
공유 링크로 들어온 친구는 시작 예산을 정하고(중간 충전 불가) 상품을 고릅니다. 상품이 3D로 떨어지면 배출구를 눌러 꺼내고 영수증을 받습니다. 재고가 없거나 예산이 부족하면 버튼이 비활성화되고, 실패한 구매는 코인을 차감하지 않습니다.

| 상품 고르기 | 배출구에서 꺼내기 | 영수증 |
|---|---|---|
| ![예산 1000코인으로 상품 고르기](docs/screenshots/buy.png) | ![상품이 배출구로 떨어진 모습](docs/screenshots/buy-drop.png) | ![받은 상품의 영수증](docs/screenshots/buy-receipt.png) |

### 5. 보관함과 장식장
뽑은 굿즈는 구매 당시 디자인 그대로 보관됩니다. 원작자가 나중에 굿즈를 고치거나 지워도 바뀌지 않습니다. 유리장·타공판·오픈 선반·스크랩 보드 장식장에 굿즈를 놓고 위치·크기·회전을 조절합니다. 장식장과 방은 링크로 공유하면 비회원도 읽기 전용으로 볼 수 있습니다.

| 보관함 | 장식장 |
|---|---|
| ![보관함 — 2D 목록과 3D 미리보기, 영수증](docs/screenshots/collection.png) | ![오픈 선반 장식장에 키링을 전시한 모습](docs/screenshots/cabinet.png) |

### 그 밖에
- 한국어 / English 전환, 효과음 켜기/끄기
- PC와 모바일 반응형 화면, 키보드 조작, 3D가 어려운 경우를 위한 텍스트 메뉴, 동작 줄이기(reduced motion) 설정 반영

<p align="center"><img src="docs/screenshots/mobile-room.png" alt="모바일 화면의 My Room" width="300"></p>

## 사용 방법

웹 서비스라 설치가 필요 없습니다. 브라우저로 **https://sodam-wd.github.io/vendie/** 에 접속하면 됩니다.

1. **가입** — 닉네임(2~15자)과 비밀번호(8자 이상)만 입력합니다. 가입 직후 **복구 코드**가 한 번만 표시되니 꼭 적어 두세요. 비밀번호를 잊었을 때 이 코드로만 재설정할 수 있습니다.
2. **굿즈 만들기** — 공방에서 이미지 → 유형 → 옵션 → 미리보기 → 저장 순서로 진행합니다.
3. **자판기 만들기** — 자판기 Studio에서 유형을 고르고 꾸밉니다.
4. **판매 등록** — 관리에서 굿즈를 등록하고 가격과 재고를 정한 뒤 공유 링크를 복사해 친구에게 보냅니다.
5. **뽑기** — 친구는 링크를 열고 로그인한 뒤 예산을 정해 뽑습니다. 배출구를 눌러야 받을 수 있어요.
6. **전시** — 보관함이나 장식장에서 굿즈를 전시하고, 원하면 장식장/방 링크를 공유합니다.

비회원은 공유 링크로 자판기·장식장·방을 구경만 할 수 있습니다. 구매와 제작은 로그인이 필요합니다.

## 지원 환경

| 항목 | 확인한 환경 |
|---|---|
| 브라우저 | Chrome (Windows, 데스크톱 1440×900). 모바일은 Chrome 390×844 화면 크기로 확인 |
| 필요 기능 | WebGL 2를 지원하는 최신 브라우저 |

Safari, Firefox, 실제 iOS/Android 기기의 터치 조작은 아직 직접 확인하지 않았습니다. WebGL을 쓸 수 없는 환경에서는 3D 대신 안내 문구와 2D 표시가 나옵니다.

## 데이터와 개인정보

- **수집하는 정보**: 닉네임과 비밀번호뿐입니다. 실명, 이메일, 전화번호는 받지 않습니다. 로그인용 계정은 서버가 무작위 비공개 주소로 만들고 외부에 보여 주지 않습니다.
- **저장 위치**: 계정, 굿즈, 자판기, 구매 기록, 장식장, 방은 Supabase(PostgreSQL/Storage) 서버에 저장됩니다. 업로드한 이미지는 비공개 저장소에 보관되고, 화면에는 1시간 동안 유효한 서명 링크로 표시됩니다.
- **브라우저 저장**: 로그인 세션, 언어·효과음 설정만 브라우저에 저장합니다. "로그인 유지"를 끄면 탭을 닫을 때 세션이 사라집니다.
- **삭제**: 설정 → 계정 탈퇴로 계정, 내가 만든 굿즈·자판기·장식장·방, 수집품이 삭제됩니다. 단, 다른 사람이 이미 구매한 굿즈는 그 사람의 구매 기록을 지키기 위해 이미지가 남습니다.
- **업로드 권리**: 내가 권리를 가진 이미지만 올려 주세요.
- **외부 통신**: Supabase 서버와만 통신합니다. 글꼴은 사이트에 포함되어 있고, 광고나 추적 도구는 없습니다.

## 알려진 제한

- 무료 Supabase 프로젝트를 사용하므로, 1주일 동안 이용이 없으면 서버가 일시정지되어 잠시 접속되지 않을 수 있습니다. 저장 용량도 무료 한도(DB 500MB, Storage 1GB) 안에서 운영됩니다.
- 업로드 이미지는 PNG/JPG/WebP, 5MB 이하, 가로·세로 8192px 이하만 가능합니다. SVG는 올릴 수 없습니다.
- 공유 링크를 끄면 새로 여는 사람은 바로 막히지만, 이미 열어 둔 화면의 이미지 링크는 최대 1시간 동안 유효합니다.
- 공방에서 이미지 위치는 슬라이더로 조정합니다(3D 화면에서 직접 끌어 옮기는 기능은 없음).
- 서버 연결(Supabase)의 실제 배포 환경 동작은 이 버전 공개 시점에 아직 검증 중입니다. 서버가 연결되지 않은 상태에서는 "서버 설정이 필요해요" 안내가 표시됩니다.

## 기술 스택

React 19 · TypeScript · Vite · Tailwind CSS · Three.js · React Three Fiber · Drei · Zustand · TanStack Query · Supabase (Auth, PostgreSQL, Storage, Edge Functions) · GitHub Pages

글꼴: [Nunito](https://fonts.google.com/specimen/Nunito), [Jua](https://fonts.google.com/specimen/Jua) (SIL Open Font License 1.1, 사이트에 포함)

## 라이선스

- **소스 코드**: [MIT License](LICENSE)
- **이미지**(`public/assets/`, `docs/images/`의 로고·캐릭터·스티커·배너): All rights reserved. 이 프로젝트 밖에서 재사용·재배포할 수 없습니다.
- **글꼴**: Nunito, Jua — SIL Open Font License 1.1

---

## 개발자 안내

일반 사용자는 이 부분이 필요 없습니다.

```bash
npm ci
npm run dev          # http://localhost:5173
npm test             # 단위·화면 흐름 테스트
npm run test:edge    # Edge Function 공통 로직 테스트
npm run build        # dist/ (GitHub Pages 경로 /vendie/)
npm run preview      # 빌드 결과 확인 (http://localhost:4173/vendie/)
```

- `.env.example`을 `.env.local`로 복사하고 본인 Supabase 프로젝트의 **Project URL과 anon(publishable) key**만 넣습니다. service role / secret key는 절대 넣지 마세요.
- 데이터베이스와 서버 함수는 `supabase/` 폴더에 있습니다(Supabase CLI 3.x). 마이그레이션은 `supabase db push --remote`, 함수는 `supabase functions deploy --use-api`로 배포합니다. 이메일 직접 가입(Allow new users to sign up)은 꺼 두어야 합니다.
- GitHub Pages 배포는 `.github/workflows/pages.yml`이 담당합니다. 저장소 Variables에 `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`를 설정하세요.
