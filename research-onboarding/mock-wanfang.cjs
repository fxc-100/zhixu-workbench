const http = require('http');
const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', c => raw += c);
  req.on('end', () => {
    const key = req.headers['x-app-key'];
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (!key || key !== 'TEST_KEY') {
      res.writeHead(401);
      return res.end(JSON.stringify({ code: 'UNAUTHORIZED', message: 'bad key' }));
    }
    if (req.url === '/openwanfang/getQuery') {
      return res.end(JSON.stringify({
        num_found: 42,
        documents: [{
          resource_type: 'Periodical',
          fields: {
            Id: 'mock202601001',
            Type: 'Periodical',
            Title: '生成式人工智能辅助文献综述的实测研究',
            Creator: ['测试作者甲', '测试作者乙'],
            Keywords: ['生成式人工智能', '文献综述'],
            Abstract: '这是一条用于验证前后端联通的模拟摘要，用于确认实时检索结果能够进入工作台题录列表。',
            PublishYear: 2026,
            PeriodicalTitle: '测试期刊',
            DOI: '10.1000/mock.2026.001',
            HasFulltext: true,
          },
        }],
      }));
    }
    res.writeHead(404);
    res.end(JSON.stringify({ code: 'NOT_FOUND' }));
  });
});
server.listen(8767, '127.0.0.1', () => console.log('mock wanfang on 8767'));
