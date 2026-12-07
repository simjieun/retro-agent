# 오늘의 핵심
- [ ] 

# 시간표
- [ ] 08:30~09:30 : 
- [ ] 09:30~10:30 : 
- [ ] 10:30~11:20 : 
- [ ] 13:00~14:00 : 
- [ ] 14:00~15:00 : 
- [ ] 15:00~16:00 : 
- [ ] 16:00~17:00 : 
- [ ] 17:00~17:30 : 

# 할 일
## 업무
- [ ] 

## 개인
- 

<%*
// 생성 시각이 아니라 데일리 노트 제목의 날짜를 기준으로 판단합니다.
const title = tp.file.title;
const noteDate = new Date(title + "T00:00:00Z");
if (!/^\d{4}-\d{2}-\d{2}$/.test(title) ||
    Number.isNaN(noteDate.getTime()) ||
    noteDate.toISOString().slice(0, 10) !== title) {
  throw new Error("데일리 노트 이름은 유효한 YYYY-MM-DD 날짜여야 합니다.");
}
if (noteDate.getUTCDay() === 5) {
  tR += `# 이번 주 돌아보기
- **끝낸 것:** 
- **즐거웠던 순간:** 
- **이번 주 후회한 말:** 
- **다음 주 가장 중요한 것:** `;
} else {
  tR += `# 오늘 한 줄
- `;
}
%>
