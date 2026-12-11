import { useState } from 'react';
import { BrowserProvider } from 'ethers';
import './App.css';

function App() {
  const [account, setAccount] = useState(null);

  // функция подключения кошелька
  const connectWallet = async () => {
    if (window.ethereum) {
      try {
        const provider = new BrowserProvider(window.ethereum);

        // запрос доступа к аккаунтам
        const accounts = await provider.send("eth_requestAccounts", []);
        setAccount(accounts[0]);
      } catch (error) {
        console.error("Ошибка подключения:", error);
      }
    } else {
      alert("Установите расширение MetaMask!");
    }
  };

  return (
      <div className="App">
        <header>
          <h1>TrustDrive</h1>
          {!account ? (
              <button onClick={connectWallet} className="connect-btn">
                Подключить кошелек
              </button>
          ) : (
              <div className="wallet-info">
                <span>Кошелек: {account.slice(0, 6)}...{account.slice(-4)}</span>
              </div>
          )}
        </header>

        <main>
          <h2>Каталог автомобилей</h2>
          <div className="catalog">
            <p>Машины загружаются...</p>
          </div>
        </main>
      </div>
  );
}

export default App;