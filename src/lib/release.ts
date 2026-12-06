export const PRODUCTION_WEB_URL = 'https://talksync-nu.vercel.app';

// GitHub Releases 최신 인스톨러 고정 링크.
// electron-builder artifactName("TalkSync-Setup.exe")과 릴리스 asset 이름이 일치해야 한다.
export const WINDOWS_INSTALLER_URL =
  'https://github.com/cakemans81-source/talksync/releases/latest/download/TalkSync-Setup.exe';

// 가상 오디오 드라이버 설치 안내 링크 (Studio '드라이버 설치' / '설치하기', DeviceSelector 공용)
// TODO: TalkSync 드라이버 공개 배포 후 교체 (MASTER_CONTEXT Phase 2)
export const VIRTUAL_AUDIO_DRIVER_URL = 'https://vb-audio.com/Cable/';
